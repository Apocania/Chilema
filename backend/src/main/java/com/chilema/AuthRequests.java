package com.chilema;

import java.nio.charset.StandardCharsets;
import java.util.*;

public final class AuthRequests {
  private AuthRequests() {}

  public record Registration(String username, String displayName, String password, Store store) {
    @Override
    public String toString() {
      return "Registration[username=" + username + ", password=[隐藏]]";
    }
  }

  public record Store(String name, String category, String description) {}

  public record Onboarding(String currentPassword, Store store) {
    @Override
    public String toString() {
      return "Onboarding[currentPassword=[隐藏]]";
    }
  }

  public static Registration registration(Map<String, Object> input, boolean merchant) {
    fields(
        input,
        merchant
            ? Set.of("username", "displayName", "password", "storeName", "category", "description")
            : Set.of("username", "displayName", "password"));
    String username = username(string(input, "username"));
    if (!username.matches("[a-z0-9_]{4,32}"))
      throw new ApiException(400, "INVALID_USERNAME", "账号须为 4–32 位字母、数字或下划线");
    String password = string(input, "password");
    int length = password.codePointCount(0, password.length());
    if (length < 8 || length > 64 || password.getBytes(StandardCharsets.UTF_8).length > 72)
      throw new ApiException(400, "INVALID_PASSWORD", "密码须为 8–64 个字符，UTF-8 长度不超过 72 字节");
    return new Registration(
        username, bounded(input, "displayName", 32), password, merchant ? store(input) : null);
  }

  public static Onboarding onboarding(Map<String, Object> input) {
    fields(input, Set.of("currentPassword", "storeName", "category", "description"));
    String password = string(input, "currentPassword");
    if (password.isEmpty() || password.length() > 100)
      throw new ApiException(400, "INVALID_REQUEST", "请填写当前密码");
    return new Onboarding(password, store(input));
  }

  public static String username(String value) {
    return value.strip().toLowerCase(Locale.ROOT);
  }

  private static Store store(Map<String, Object> input) {
    String category = bounded(input, "category", 32);
    if (!Set.of("家常菜", "轻食", "面食", "饮品").contains(category))
      throw new ApiException(400, "INVALID_CATEGORY", "请选择店铺类目");
    return new Store(
        bounded(input, "storeName", 100), category, bounded(input, "description", 240));
  }

  private static String bounded(Map<String, Object> input, String key, int max) {
    String value = string(input, key).strip();
    if (value.isEmpty() || value.length() > max)
      throw new ApiException(400, "INVALID_REQUEST", "请检查昵称和店铺信息的填写长度");
    return value;
  }

  private static String string(Map<String, Object> input, String key) {
    if (!(input.get(key) instanceof String value))
      throw new ApiException(400, "INVALID_REQUEST", "请完整填写注册或开店信息");
    return value;
  }

  private static void fields(Map<String, Object> input, Set<String> allowed) {
    if (!allowed.containsAll(input.keySet()))
      throw new ApiException(400, "INVALID_REQUEST", "请求包含不支持的字段");
  }
}
