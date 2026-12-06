package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;

/** Deterministic task-condition validation; model prose is never proof a condition was met. */
@Service
public class PreferenceResolutionService {
  private final Db db;
  private final PersonalizationStore profiles;

  public PreferenceResolutionService(Db db, PersonalizationStore profiles) {
    this.db = db;
    this.profiles = profiles;
  }

  public Map<String, Object> resolve(long user, Map<String, Object> task) {
    var result = new LinkedHashMap<>(task);
    String scene =
        Objects.toString(task.get("mealPeriod"), BehaviorEventService.mealPeriod(db.now()));
    result.put("mealPeriod", scene);
    var state = profiles.state(user, false);
    var excluded = new LinkedHashSet<String>();
    Object raw = task.get("excludedIngredients");
    if (raw instanceof List<?> list) list.forEach(x -> excluded.add(x.toString()));
    Map<String, Object> spice = null;
    for (var feature : profiles.features(user)) {
      if (!"EXPLICIT".equals(s(feature, "source_type"))) continue;
      if (!"ALL".equals(s(feature, "scene")) && !scene.equals(s(feature, "scene"))) continue;
      if ("EXCLUDE_INGREDIENT".equals(s(feature, "feature_key")))
        excluded.add(s(feature, "feature_value"));
      if ("SPICE_MAX".equals(s(feature, "feature_key"))
          && (spice == null || scene.equals(s(feature, "scene")))) spice = feature;
    }
    if (spice != null
        && bool(state, "personalization_enabled")
        && !task.containsKey("maxSpiceLevel"))
      result.put("maxSpiceLevel", Long.parseLong(s(spice, "feature_value")));
    result.put("excludedIngredients", List.copyOf(excluded));
    result.put("profileRevision", n(state, "control_revision"));
    return result;
  }

  public Map<String, Object> normalize(Map<String, Object> input) {
    var result = new LinkedHashMap<>(input);
    String arrival = s(input, "latestArrivalAt");
    if (arrival != null) {
      try {
        var instant = Instant.parse(arrival);
        require(
            instant.isAfter(db.now().toInstant(ZoneOffset.UTC)),
            "ARRIVAL_TIME_PASSED",
            "最晚到达时间已过去，请重新指定");
        result.put("latestArrivalAt", instant.toString());
      } catch (java.time.format.DateTimeParseException invalid) {
        throw new ApiException(400, "INVALID_ARRIVAL", "请提供带时区的有效到达时间");
      }
    }
    @SuppressWarnings("unchecked")
    var excluded = (List<String>) input.get("excludedIngredients");
    result.put("excludedIngredients", excluded.stream().map(String::trim).distinct().toList());
    return result;
  }

  public void validate(Map<String, Object> snapshot, Map<String, Object> constraints) {
    Object maximum = constraints.get("maxSpiceLevel");
    @SuppressWarnings("unchecked")
    List<String> excluded =
        (List<String>) constraints.getOrDefault("excludedIngredients", List.of());
    @SuppressWarnings("unchecked")
    var items = (List<Map<String, Object>>) snapshot.get("items");
    for (var item : items) {
      if (maximum != null) {
        require(item.get("spiceLevel") != null, "ATTRIBUTE_UNKNOWN", "餐品辣度未明确，暂不能确认符合要求");
        require(
            n(item, "spiceLevel") <= ((Number) maximum).longValue(),
            "DIETARY_CONFLICT",
            "餐品辣度不符合本次要求");
      }
      if (!excluded.isEmpty()) {
        require(bool(item, "ingredientsKnown"), "ATTRIBUTE_UNKNOWN", "餐品食材信息不完整，暂不能确认排除要求");
        @SuppressWarnings("unchecked")
        var ingredients = (List<String>) item.get("ingredients");
        require(
            excluded.stream()
                .noneMatch(term -> ingredients.stream().anyMatch(x -> conflicts(term, x))),
            "DIETARY_CONFLICT",
            "餐品包含本次要求排除的食材");
      }
    }
    String arrival = s(constraints, "latestArrivalAt");
    if (arrival != null)
      require(
          !db.now()
              .toInstant(ZoneOffset.UTC)
              .plusSeconds(n(snapshot, "etaMinutes") * 60)
              .isAfter(Instant.parse(arrival)),
          "ARRIVAL_NOT_MET",
          "模拟到达时间不满足本次要求");
  }

  private boolean conflicts(String excluded, String ingredient) {
    var aliases = Map.of("牛奶", "乳制品", "奶", "乳制品", "鸡蛋", "鸡蛋", "面粉", "小麦", "酱油", "大豆");
    excluded = aliases.getOrDefault(excluded, excluded);
    ingredient = aliases.getOrDefault(ingredient, ingredient);
    if (excluded.equals(ingredient)) return true;
    var nuts = Set.of("花生", "核桃", "杏仁", "腰果", "榛子", "开心果");
    return ("坚果".equals(excluded) && nuts.contains(ingredient))
        || ("坚果".equals(ingredient) && nuts.contains(excluded));
  }
}
