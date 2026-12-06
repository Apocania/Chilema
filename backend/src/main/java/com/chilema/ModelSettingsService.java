package com.chilema;

import static com.chilema.Data.*;

import jakarta.validation.Validator;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ModelSettingsService {
  public record Settings(
      boolean enabled,
      @NotNull @Pattern(regexp = "responses|chat_completions") String protocol,
      @NotBlank @Size(max = 500) String baseUrl,
      @NotBlank @Size(max = 160) String model,
      @NotNull @Pattern(regexp = "|[0-9a-fA-F-]{36}") String credentialRef,
      @Min(5) @Max(120) int requestTimeout,
      @Min(256) @Max(16384) int maxOutputTokens,
      @Min(1) @Max(20) int maxTurns,
      @Min(1) @Max(40) int maxTools,
      @Min(15) @Max(300) int taskTimeout) {}

  private final JdbcTemplate jdbc;
  private final Json json;
  private final Validator validator;
  private final String serviceUrl, serviceToken;
  private final HttpClient http =
      HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

  public ModelSettingsService(
      JdbcTemplate jdbc,
      Json json,
      Validator validator,
      @Value("${chilema.agent.service-url:http://127.0.0.1:18100}") String serviceUrl,
      @Value("${chilema.agent.worker-token:}") String serviceToken) {
    this.jdbc = jdbc;
    this.json = json;
    this.validator = validator;
    this.serviceUrl = serviceUrl;
    this.serviceToken = serviceToken;
  }

  public Map<String, Object> row(long revision) {
    var rows =
        revision == 0
            ? jdbc.queryForList("SELECT * FROM agent_model_settings ORDER BY revision DESC LIMIT 1")
            : jdbc.queryForList("SELECT * FROM agent_model_settings WHERE revision=?", revision);
    return rows.isEmpty() ? null : rows.getFirst();
  }

  public Map<String, Object> view() {
    return publicView(true);
  }

  private Map<String, Object> metadataView() {
    return publicView(false);
  }

  private Map<String, Object> publicView(boolean checkCredential) {
    var r = row(0);
    if (r == null)
      return map(
          "revision",
          0,
          "enabled",
          false,
          "protocol",
          "chat_completions",
          "baseUrl",
          "https://api.openai.com/v1",
          "model",
          "",
          "hasKey",
          false,
          "requestTimeout",
          45,
          "maxOutputTokens",
          2048,
          "maxTurns",
          8,
          "maxTools",
          16,
          "taskTimeout",
          120);
    var result = describe(r);
    boolean available = checkCredential && credentialAvailable(r);
    result.put("hasKey", available);
    result.put("keyLifetime", "PROCESS");
    result.put("testedAt", iso(r, "tested_at"));
    result.put("testOk", available ? r.get("test_ok") : null);
    result.put("testSummary", available ? r.get("test_summary") : null);
    return result;
  }

  @Transactional
  public Map<String, Object> save(Settings input) {
    URI uri;
    try {
      uri = URI.create(input.baseUrl().trim());
    } catch (IllegalArgumentException e) {
      throw new ApiException(400, "INVALID_MODEL_URL", "模型地址无效");
    }
    if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
        || uri.getHost() == null
        || uri.getUserInfo() != null
        || uri.getQuery() != null
        || uri.getFragment() != null
        || ("http".equals(uri.getScheme())
            && !Set.of("localhost", "127.0.0.1", "[::1]").contains(uri.getHost())))
      throw new ApiException(
          400, "INVALID_MODEL_URL", "远程模型必须使用 HTTPS，HTTP 仅允许本机回环地址；地址不得含凭据或查询参数");
    jdbc.update(
        "INSERT INTO"
            + " agent_model_settings(enabled,protocol,base_url,model,credential_ref,request_timeout,max_output_tokens,max_turns,max_tools,task_timeout)"
            + " VALUES(?,?,?,?,?,?,?,?,?,?)",
        input.enabled(),
        input.protocol(),
        input.baseUrl().trim().replaceAll("/+$", ""),
        input.model().trim(),
        input.credentialRef(),
        input.requestTimeout(),
        input.maxOutputTokens(),
        input.maxTurns(),
        input.maxTools(),
        input.taskTimeout());
    return metadataView();
  }

  @Transactional
  public Map<String, Object> saveValidated(Map<String, Object> input) {
    Settings value;
    try {
      value = json.convert(input, Settings.class);
    } catch (RuntimeException e) {
      throw new ApiException(400, "INVALID_REQUEST", "模型配置字段无效");
    }
    if (!validator.validate(value).isEmpty())
      throw new ApiException(400, "INVALID_REQUEST", "模型配置字段无效");
    return save(value);
  }

  public Map<String, Object> runtime(Map<String, Object> r) {
    return describe(r);
  }

  private boolean credentialAvailable(Map<String, Object> r) {
    if (s(r, "credential_ref").isBlank() || serviceToken.isBlank()) return false;
    try {
      var request =
          HttpRequest.newBuilder(URI.create(serviceUrl + "/internal/credentials/status"))
              .timeout(Duration.ofSeconds(2))
              .header("Content-Type", "application/json")
              .header("X-Agent-Service", serviceToken)
              .POST(
                  HttpRequest.BodyPublishers.ofString(
                      json.write(
                          map(
                              "credentialRef",
                              s(r, "credential_ref"),
                              "baseUrl",
                              s(r, "base_url")))))
              .build();
      var response = http.send(request, HttpResponse.BodyHandlers.ofString());
      return response.statusCode() == 200
          && Boolean.TRUE.equals(json.read(response.body()).get("hasKey"));
    } catch (Exception e) {
      if (e instanceof InterruptedException) Thread.currentThread().interrupt();
      return false;
    }
  }

  private Map<String, Object> describe(Map<String, Object> r) {
    return map(
        "revision",
        n(r, "revision"),
        "enabled",
        bool(r, "enabled"),
        "protocol",
        s(r, "protocol"),
        "baseUrl",
        s(r, "base_url"),
        "model",
        s(r, "model"),
        "credentialRef",
        s(r, "credential_ref"),
        "requestTimeout",
        n(r, "request_timeout"),
        "maxOutputTokens",
        n(r, "max_output_tokens"),
        "maxTurns",
        n(r, "max_turns"),
        "maxTools",
        n(r, "max_tools"),
        "taskTimeout",
        n(r, "task_timeout"));
  }

  public Map<String, Object> test() {
    var r = row(0);
    if (r == null) throw new ApiException(409, "MODEL_NOT_CONFIGURED", "请先保存模型配置");
    if (serviceToken.isBlank()) throw new ApiException(503, "AGENT_UNAVAILABLE", "Agent 内部服务尚未配置");
    boolean ok = false;
    String summary;
    try {
      var request =
          HttpRequest.newBuilder(URI.create(serviceUrl + "/internal/probe"))
              .timeout(Duration.ofSeconds(n(r, "request_timeout") * 2 + 10))
              .header("Content-Type", "application/json")
              .header("X-Agent-Service", serviceToken)
              .POST(HttpRequest.BodyPublishers.ofString(json.write(runtime(r))))
              .build();
      var response = http.send(request, HttpResponse.BodyHandlers.ofString());
      var result = json.read(response.body());
      ok = response.statusCode() == 200 && Boolean.TRUE.equals(result.get("ok"));
      summary = ok ? "认证、工具调用、工具结果回传均通过" : Objects.toString(result.get("message"), "模型能力探测失败");
    } catch (Exception e) {
      if (e instanceof InterruptedException) Thread.currentThread().interrupt();
      summary = "无法完成能力探测，请检查 Agent 服务、模型地址和请求超时";
    }
    // Persist only controlled, credential-free probe messages.
    summary = summary.substring(0, Math.min(450, summary.length()));
    jdbc.update(
        "UPDATE agent_model_settings SET tested_at=UTC_TIMESTAMP(6),test_ok=?,test_summary=? WHERE"
            + " revision=?",
        ok,
        summary,
        n(r, "revision"));
    return map("ok", ok, "message", summary, "revision", n(r, "revision"));
  }
}
