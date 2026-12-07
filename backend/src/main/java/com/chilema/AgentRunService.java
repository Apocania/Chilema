package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AgentRunService {
  private final AgentStore store;
  private final Db db;
  private final Json json;
  private final ModelSettingsService models;
  private final RequestLimiter limiter;
  private final AgentCardService cards;
  private final PersonalizationStore profiles;

  public AgentRunService(
      AgentStore store,
      Db db,
      Json json,
      ModelSettingsService models,
      RequestLimiter limiter,
      AgentCardService cards,
      PersonalizationStore profiles) {
    this.store = store;
    this.db = db;
    this.json = json;
    this.models = models;
    this.limiter = limiter;
    this.cards = cards;
    this.profiles = profiles;
  }

  @Transactional
  public Map<String, Object> create(long user, String conversationId) {
    UUID.fromString(conversationId);
    db.lockUser(user);
    var previous = store.one("SELECT * FROM agent_conversations WHERE id=?", conversationId);
    if (previous != null) return store.conversation(user, conversationId);
    store
        .jdbc()
        .update(
            "INSERT INTO agent_conversations(id,user_id,title) VALUES(?,?,'新的选餐会话')",
            conversationId,
            user);
    return store.conversation(user, conversationId);
  }

  public List<Map<String, Object>> list(long user) {
    return store
        .jdbc()
        .queryForList(
            "SELECT id,title,revision,created_at,updated_at FROM agent_conversations WHERE"
                + " user_id=? ORDER BY updated_at DESC LIMIT 100",
            user)
        .stream()
        .map(
            r ->
                map(
                    "id",
                    s(r, "id"),
                    "title",
                    s(r, "title"),
                    "revision",
                    n(r, "revision"),
                    "updatedAt",
                    iso(r, "updated_at")))
        .toList();
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> message(
      long user, String conversation, AgentRequests.Message message) {
    db.lockUser(user);
    var c = store.conversation(user, conversation);
    var previous =
        store.one(
            "SELECT run_id,payload FROM agent_events WHERE conversation_id=? AND request_key=?",
            conversation,
            message.requestKey());
    if (previous != null) {
      var payload = json.read(s(previous, "payload"));
      require(
          message.text().equals(s(payload, "text"))
              && Objects.equals(
                  message.addressId() == null ? null : message.addressId().longValue(),
                  payload.get("addressId") == null ? null : n(payload, "addressId")),
          "IDEMPOTENCY_CONFLICT",
          "同一请求键不能用于不同消息");
      return view(store.run(s(previous, "run_id")));
    }
    var model = models.row(0);
    if (model == null || !bool(model, "enabled"))
      throw new ApiException(503, "AGENT_NOT_CONFIGURED", "选餐助手暂未启用，可以先手动选餐");
    limiter.agent(user);
    if (message.addressId() != null && db.address(user, message.addressId()) == null)
      throw new ApiException(404, "ADDRESS_NOT_FOUND", "收货地址不存在");
    store
        .jdbc()
        .update(
            "UPDATE agent_runs SET state='CANCELLED',lease_until=NULL WHERE conversation_id=? AND"
                + " state IN('QUEUED','RUNNING')",
            conversation);
    long revision = n(c, "revision") + 1;
    store
        .jdbc()
        .update(
            "UPDATE agent_conversations SET"
                + " title=IF(revision=0,?,title),revision=?,updated_at=UTC_TIMESTAMP(6) WHERE id=?",
            message.text().substring(0, Math.min(50, message.text().length())),
            revision,
            conversation);
    String run = id();
    store
        .jdbc()
        .update(
            "INSERT INTO"
                + " agent_runs(id,conversation_id,user_id,conversation_revision,model_revision,profile_revision)"
                + " VALUES(?,?,?,?,?,?)",
            run,
            conversation,
            user,
            revision,
            n(model, "revision"),
            n(profiles.state(user, false), "control_revision"));
    store
        .jdbc()
        .update(
            "INSERT INTO agent_events(conversation_id,run_id,event_type,payload,request_key)"
                + " VALUES(?,?,'message',?,?)",
            conversation,
            run,
            json.write(
                map("role", "user", "text", message.text(), "addressId", message.addressId())),
            message.requestKey());
    store.event(conversation, run, "run.state", map("runId", run, "state", "QUEUED"));
    // A new turn may change selection requirements before the model writes structured constraints.
    // Serialize invalidation with checkout under the user lock, rather than leave an old quote
    // payable.
    cards.invalidateUnpaid(store.run(run));
    return view(store.run(run));
  }

  @Transactional
  public void cancel(long user, String conversation) {
    db.lockUser(user);
    store.conversation(user, conversation);
    var active =
        store
            .jdbc()
            .queryForList(
                "SELECT id FROM agent_runs WHERE conversation_id=? AND state"
                    + " IN('QUEUED','RUNNING')",
                conversation);
    store
        .jdbc()
        .update(
            "UPDATE agent_runs SET state='CANCELLED',lease_until=NULL WHERE conversation_id=? AND"
                + " state IN('QUEUED','RUNNING')",
            conversation);
    // Match worker writes: lock runs before the conversation to avoid a cancellation/finish cycle.
    store
        .jdbc()
        .update("UPDATE agent_conversations SET revision=revision+1 WHERE id=?", conversation);
    for (var r : active)
      store.event(
          conversation, s(r, "id"), "run.state", map("runId", s(r, "id"), "state", "CANCELLED"));
  }

  public Map<String, Object> view(Map<String, Object> run) {
    return map(
        "id",
        s(run, "id"),
        "conversationId",
        s(run, "conversation_id"),
        "state",
        s(run, "state"),
        "modelRevision",
        n(run, "model_revision"),
        "turns",
        n(run, "turns"),
        "toolCount",
        n(run, "tool_count"),
        "errorCode",
        s(run, "error_code"),
        "errorMessage",
        s(run, "error_message"),
        "createdAt",
        iso(run, "created_at"));
  }

  @Transactional
  public void expireRuns() {
    expireLocked();
  }

  private void expireLocked() {
    for (var run :
        store
            .jdbc()
            .queryForList(
                "SELECT * FROM agent_runs WHERE state='RUNNING' AND deadline_at<=UTC_TIMESTAMP(6)"
                    + " LIMIT 20 FOR UPDATE SKIP LOCKED")) store.timeout(run);
  }

  @Transactional
  public Map<String, Object> claim() {
    expireLocked();
    var run =
        store.one(
            "SELECT * FROM agent_runs WHERE state='QUEUED' OR (state='RUNNING' AND"
                + " lease_until<UTC_TIMESTAMP(6) AND deadline_at>UTC_TIMESTAMP(6)) ORDER BY"
                + " created_at LIMIT 1 FOR UPDATE SKIP LOCKED");
    if (run == null) return map("run", null);
    var config = models.row(n(run, "model_revision"));
    var current = models.row(0);
    if (current == null || !bool(current, "enabled")) {
      store
          .jdbc()
          .update(
              "UPDATE agent_runs SET"
                  + " state='FAILED',lease_until=NULL,error_code='AGENT_DISABLED',error_message='选餐助手已暂停'"
                  + " WHERE id=?",
              s(run, "id"));
      store.event(
          s(run, "conversation_id"),
          s(run, "id"),
          "run.state",
          map("runId", s(run, "id"), "state", "FAILED", "message", "选餐助手已暂停"));
      return map("run", null);
    }
    Map<String, Object> runtimeConfig;
    try {
      runtimeConfig = models.runtime(config);
    } catch (ApiException unavailable) {
      store
          .jdbc()
          .update(
              "UPDATE agent_runs SET state='FAILED',lease_until=NULL,error_code=?,error_message=?"
                  + " WHERE id=?",
              unavailable.code,
              unavailable.getMessage(),
              s(run, "id"));
      store.event(
          s(run, "conversation_id"),
          s(run, "id"),
          "run.state",
          map("runId", s(run, "id"), "state", "FAILED", "message", unavailable.getMessage()));
      return map("run", null);
    }
    store
        .jdbc()
        .update(
            "UPDATE agent_runs SET"
                + " state='RUNNING',lease_version=lease_version+1,lease_until=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL"
                + " 30 SECOND),started_at=COALESCE(started_at,UTC_TIMESTAMP(6)),deadline_at=COALESCE(deadline_at,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL"
                + " ? SECOND)) WHERE id=?",
            n(config, "task_timeout"),
            s(run, "id"));
    run = store.run(s(run, "id"));
    List<Map<String, Object>> initial = new ArrayList<>();
    var messages =
        store
            .jdbc()
            .queryForList(
                "SELECT payload FROM agent_events WHERE conversation_id=? AND event_type='message'"
                    + " AND id>? ORDER BY id DESC LIMIT 24",
                s(run, "conversation_id"),
                n(profiles.state(n(run, "user_id"), false), "history_after_event_id"));
    Collections.reverse(messages);
    Long address = null;
    for (var m : messages) {
      var data = json.read(s(m, "payload"));
      initial.add(map("role", s(data, "role"), "content", s(data, "text")));
      if ("user".equals(s(data, "role")) && data.get("addressId") != null)
        address = n(data, "addressId");
    }
    var addresses =
        db.addresses(n(run, "user_id")).stream()
            .map(a -> map("id", n(a, "id"), "label", s(a, "label")))
            .toList();
    store.event(
        s(run, "conversation_id"),
        s(run, "id"),
        "run.state",
        map("runId", s(run, "id"), "state", "RUNNING"));
    Object modelState =
        run.get("model_state") == null
            ? initial
            : json.read("{\"items\":" + s(run, "model_state") + "}").get("items");
    Object pending =
        run.get("pending_calls") == null
            ? List.of()
            : json.read("{\"items\":" + s(run, "pending_calls") + "}").get("items");
    return map(
        "run",
        map(
            "id",
            s(run, "id"),
            "conversationId",
            s(run, "conversation_id"),
            "leaseVersion",
            n(run, "lease_version"),
            "deadlineAt",
            iso(run, "deadline_at"),
            "state",
            modelState,
            "pending",
            pending,
            "turns",
            n(run, "turns"),
            "toolCount",
            n(run, "tool_count"),
            "config",
            runtimeConfig,
            "addresses",
            addresses,
            "addressId",
            address,
            "cards",
            cards.modelContext(n(run, "user_id"), s(run, "conversation_id")),
            "constraints",
            store.constraints(s(run, "conversation_id")),
            "usage",
            run.get("usage_data") == null ? map() : json.read(s(run, "usage_data")),
            "profileRevision",
            n(run, "profile_revision"),
            "cardReady",
            store.one("SELECT id FROM agent_cards WHERE run_id=? LIMIT 1", s(run, "id")) != null));
  }

  @Transactional
  public Map<String, Object> heartbeat(String id, long lease) {
    var run = store.activeRun(id, lease);
    require(time(run, "deadline_at").isAfter(db.now()), "RUN_TIMEOUT", "选餐任务已超时");
    store
        .jdbc()
        .update(
            "UPDATE agent_runs SET lease_until=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 SECOND) WHERE"
                + " id=?",
            id);
    return map("active", true);
  }

  @Transactional
  public String delta(String id, Map<String, Object> input) {
    var run = store.activeRun(id, n(input, "leaseVersion"));
    require(
        n(input, "turn") == n(run, "turns")
            && input.get("text") instanceof String text
            && text.length() <= 30000,
        "INVALID_DELTA",
        "回复片段无效");
    return s(run, "conversation_id");
  }

  @Transactional
  public Map<String, Object> checkpoint(String id, Map<String, Object> input) {
    var run = store.activeRun(id, n(input, "leaseVersion"));
    var config = models.row(n(run, "model_revision"));
    require(
        n(input, "turns") >= n(run, "turns") && n(input, "turns") <= n(config, "max_turns"),
        "RUN_LIMIT",
        "模型轮数已达到上限");
    String state = json.write(input.get("state")), pending = json.write(input.get("pending"));
    require(
        input.get("state") instanceof List<?>
            && input.get("pending") instanceof List<?>
            && state.length() < 1000000
            && pending.length() < 200000,
        "INVALID_CHECKPOINT",
        "任务状态过大或无效");
    store
        .jdbc()
        .update(
            "UPDATE agent_runs SET model_state=?,pending_calls=?,turns=?,usage_data=? WHERE id=?",
            state,
            pending,
            n(input, "turns"),
            json.write(input.getOrDefault("usage", map())),
            id);
    return map("saved", true);
  }

  @Transactional
  public Map<String, Object> finish(String id, Map<String, Object> input) {
    var previous = store.run(id);
    if (!Set.of("QUEUED", "RUNNING").contains(s(previous, "state"))
        && n(previous, "lease_version") == n(input, "leaseVersion")) return view(previous);
    var run = store.leasedRun(id, n(input, "leaseVersion"));
    if (!time(run, "deadline_at").isAfter(db.now())) {
      store.timeout(run);
      return view(store.run(id));
    }
    String text = Objects.toString(input.get("text"), "");
    require(text.length() <= 30000, "INVALID_REPLY", "回复过长");
    boolean failed = Boolean.TRUE.equals(input.get("failed"));
    boolean card = store.one("SELECT id FROM agent_cards WHERE run_id=? LIMIT 1", id) != null;
    String state = failed ? "FAILED" : card ? "CARD_READY" : "WAITING_INPUT";
    String code = failed ? Objects.toString(input.get("code"), "AGENT_FAILED") : null;
    if (failed && code.length() > 64) code = "AGENT_FAILED";
    store
        .jdbc()
        .update(
            "UPDATE agent_runs SET state=?,lease_until=NULL,error_code=?,error_message=? WHERE"
                + " id=?",
            state,
            code,
            failed ? text.substring(0, Math.min(500, text.length())) : null,
            id);
    if (!text.isBlank())
      store.event(
          s(run, "conversation_id"),
          id,
          "message",
          map("role", "assistant", "text", text, "failed", failed));
    store.event(
        s(run, "conversation_id"),
        id,
        "run.state",
        map("runId", id, "state", state, "message", failed ? text : null));
    return view(store.run(id));
  }
}
