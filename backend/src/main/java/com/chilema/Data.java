package com.chilema;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;

public final class Data {
  private Data() {}

  public static Map<String, Object> map(Object... pairs) {
    Map<String, Object> result = new LinkedHashMap<>();
    for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]);
    return result;
  }

  public static long n(Map<String, ?> row, String key) {
    Object v = row.get(key);
    return v == null ? 0 : ((Number) v).longValue();
  }

  public static String s(Map<String, ?> row, String key) {
    Object v = row.get(key);
    return v == null ? null : v.toString();
  }

  public static boolean bool(Map<String, ?> row, String key) {
    Object v = row.get(key);
    return Boolean.TRUE.equals(v) || (v instanceof Number n && n.intValue() != 0);
  }

  public static LocalDateTime time(Map<String, ?> row, String key) {
    Object v = row.get(key);
    if (v == null) return null;
    if (v instanceof LocalDateTime t) return t;
    if (v instanceof java.sql.Timestamp t) return t.toLocalDateTime();
    return LocalDateTime.parse(v.toString().replace(' ', 'T'));
  }

  public static String iso(Map<String, ?> row, String key) {
    var t = time(row, key);
    return t == null ? null : t.toInstant(ZoneOffset.UTC).toString();
  }

  public static String hash(String value) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (java.security.NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  public static String id() {
    return UUID.randomUUID().toString();
  }
}
