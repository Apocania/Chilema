package com.chilema;

import java.util.*;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class Json {
  private final JsonMapper mapper;

  public Json(JsonMapper mapper) {
    this.mapper = mapper;
  }

  public String write(Object value) {
    return mapper.writeValueAsString(value);
  }

  public <T> T convert(Object value, Class<T> type) {
    return mapper.convertValue(value, type);
  }

  public String canonical(Object value) {
    return mapper
        .writer()
        .with(tools.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
        .writeValueAsString(value);
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> read(String value) {
    return mapper.readValue(value, LinkedHashMap.class);
  }

  @SuppressWarnings("unchecked")
  public List<Map<String, Object>> items(Map<String, Object> snapshot) {
    return (List<Map<String, Object>>) snapshot.get("items");
  }
}
