package com.chilema;

import static com.chilema.Data.*;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

/** Validate raw JSON before Jackson can coerce a fractional ID, quantity, boolean or string. */
@Component
public class AgentToolContract {
  private final Map<String, Map<String, Object>> tools = new LinkedHashMap<>();

  @SuppressWarnings("unchecked")
  public AgentToolContract(Json json) throws java.io.IOException {
    var file = new ClassPathResource("contracts/agent-tools.schema.json");
    try (var input = file.getInputStream()) {
      var root = json.read(new String(input.readAllBytes(), StandardCharsets.UTF_8));
      for (var tool : (List<Map<String, Object>>) root.get("tools"))
        tools.put(s(tool, "name"), tool);
    }
  }

  public List<Map<String, Object>> definitions() {
    return List.copyOf(tools.values());
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> validate(String name, Object raw) {
    var tool = tools.get(name);
    if (tool == null) throw new ApiException(400, "INVALID_TOOL", "未知工具");
    check(raw, (Map<String, Object>) tool.get("parameters"));
    return (Map<String, Object>) raw;
  }

  @SuppressWarnings("unchecked")
  private void check(Object value, Map<String, Object> schema) {
    Object type = schema.get("type");
    if (type instanceof List<?> kinds) {
      if (value == null && kinds.contains("null")) return;
      type = kinds.stream().filter(k -> !"null".equals(k)).findFirst().orElse(null);
    }
    boolean valid;
    switch (Objects.toString(type)) {
      case "object" -> {
        var properties = (Map<String, Object>) schema.get("properties");
        if (!(value instanceof Map<?, ?> object) || !object.keySet().equals(properties.keySet())) {
          invalid();
          return;
        }
        for (var entry : properties.entrySet())
          check(object.get(entry.getKey()), (Map<String, Object>) entry.getValue());
        return;
      }
      case "array" -> {
        if (!(value instanceof List<?> list)
            || list.size() < n(schema, "minItems")
            || list.size() > n(schema, "maxItems")) {
          invalid();
          return;
        }
        for (Object item : list) check(item, (Map<String, Object>) schema.get("items"));
        return;
      }
      case "integer" -> {
        valid =
            value instanceof Integer
                || value instanceof Long
                || value instanceof Short
                || value instanceof Byte
                || value instanceof BigInteger;
        if (valid) {
          var number = new BigInteger(value.toString());
          valid =
              number.compareTo(new BigInteger(schema.get("minimum").toString())) >= 0
                  && number.compareTo(new BigInteger(schema.get("maximum").toString())) <= 0;
        }
      }
      case "string" ->
          valid =
              value instanceof String text
                  && (!schema.containsKey("maxLength")
                      || text.codePointCount(0, text.length()) <= n(schema, "maxLength"))
                  && (!schema.containsKey("pattern") || text.matches(s(schema, "pattern")));
      default -> throw new IllegalStateException("Unsupported tool schema type");
    }
    if (!valid) invalid();
  }

  private void invalid() {
    throw new ApiException(
        400, "INVALID_TOOL_ARGUMENTS", "工具参数必须严格符合 Schema；整数不能使用小数、字符串或布尔值，禁止额外字段");
  }
}
