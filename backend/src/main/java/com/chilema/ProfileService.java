package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProfileService {
  private final PersonalizationStore store;
  private final AgentStore agent;
  private final Db db;
  private final Json json;
  private final MemoryService memories;

  public ProfileService(
      PersonalizationStore store, AgentStore agent, Db db, Json json, MemoryService memories) {
    this.store = store;
    this.agent = agent;
    this.db = db;
    this.json = json;
    this.memories = memories;
  }

  public Map<String, Object> view(long user) {
    var state = store.state(user, false);
    return map(
        "revision",
        n(state, "control_revision"),
        "projectionRevision",
        n(state, "projection_revision"),
        "learningEnabled",
        bool(state, "learning_enabled"),
        "personalizationEnabled",
        bool(state, "personalization_enabled"),
        "updatedAt",
        iso(state, "projected_at"),
        "dataOrigin",
        s(state, "data_origin"),
        "features",
        store.features(user).stream().map(this::featureView).toList(),
        "suppressed",
        store.list(
            "SELECT scope,feature_key,feature_value,scene FROM profile_suppressions WHERE user_id=?"
                + " AND blocked=TRUE",
            user));
  }

  public Map<String, Object> featureView(Map<String, Object> f) {
    var evidence =
        store.list(
            "SELECT source_type,source_id,contribution,occurred_at FROM profile_feature_evidence"
                + " WHERE feature_id=? ORDER BY occurred_at DESC LIMIT 5",
            s(f, "id"));
    return map(
        "id",
        s(f, "id"),
        "key",
        s(f, "feature_key"),
        "value",
        s(f, "feature_value"),
        "scene",
        s(f, "scene"),
        "source",
        s(f, "source_type"),
        "score",
        f.get("score"),
        "confidence",
        f.get("confidence"),
        "evidenceCount",
        n(f, "evidence_count"),
        "observedAt",
        iso(f, "observed_at"),
        "evidence",
        evidence.stream()
            .map(
                e ->
                    map(
                        "type",
                        s(e, "source_type"),
                        "id",
                        s(e, "source_id"),
                        "at",
                        iso(e, "occurred_at")))
            .toList());
  }

  public void validateFeature(ProfileRequests.Feature feature) {
    String key = feature.key(), value = feature.value();
    require(
        Set.of("CATEGORY", "STORE", "SPICE_MAX", "PRICE_MAX", "EXCLUDE_INGREDIENT").contains(key),
        "INVALID_PREFERENCE",
        "不支持该偏好类型");
    require(
        value != null && !value.isBlank() && value.length() <= 160, "INVALID_PREFERENCE", "偏好值无效");
    if ("SPICE_MAX".equals(key)) require(value.matches("[0-3]"), "INVALID_PREFERENCE", "辣度应为 0–3");
    if ("PRICE_MAX".equals(key)) {
      require(value.matches("[1-9][0-9]{0,6}"), "INVALID_PREFERENCE", "价格偏好需为人民币分");
    }
    if ("STORE".equals(key)) {
      require(
          value.matches("[1-9][0-9]{0,17}") && db.store(Long.parseLong(value)) != null,
          "INVALID_PREFERENCE",
          "店铺不存在");
    }
    if ("CATEGORY".equals(key))
      require(
          db.stores().stream().anyMatch(x -> value.equals(s(x, "category"))),
          "INVALID_PREFERENCE",
          "请选择已有餐品类目");
    if ("EXCLUDE_INGREDIENT".equals(key))
      require(
          value.length() <= 40 && value.matches("[\\p{L}\\p{N}]+"),
          "INVALID_PREFERENCE",
          "请使用明确的单项食材名称");
    require(
        feature.scene() == null
            || Set.of("ALL", "BREAKFAST", "LUNCH", "DINNER", "LATE_NIGHT")
                .contains(feature.scene()),
        "INVALID_PREFERENCE",
        "餐段无效");
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> patch(long user, ProfileRequests.Patch request) {
    db.lockUser(user);
    var state = store.state(user, true);
    checkRevision(state, request.revision());
    require(
        request.feature() != null
            || request.learningEnabled() != null
            || request.personalizationEnabled() != null,
        "INVALID_PREFERENCE",
        "请选择需要修改的偏好或设置");
    if (request.feature() != null) putExplicit(user, request.feature());
    long boundary = store.boundary(user);
    if (request.learningEnabled() != null) {
      boolean enabled = request.learningEnabled();
      if (enabled && !bool(state, "learning_enabled")) {
        store.update(
            "UPDATE user_profile_state SET learning_after_seq=?,learning_until_seq=NULL WHERE"
                + " user_id=?",
            boundary,
            user);
        store.update(
            "DELETE FROM memory_items WHERE user_id=? AND source_type='FEATURE' AND source_id"
                + " IN(SELECT id FROM profile_features WHERE user_id=? AND source_type='INFERRED')",
            user,
            user);
        store.update(
            "DELETE FROM profile_features WHERE user_id=? AND source_type='INFERRED'", user);
      }
      if (!enabled)
        store.update(
            "UPDATE user_profile_state SET learning_until_seq=? WHERE user_id=?", boundary, user);
      store.update(
          "UPDATE user_profile_state SET learning_enabled=? WHERE user_id=?", enabled, user);
    }
    if (request.personalizationEnabled() != null)
      store.update(
          "UPDATE user_profile_state SET personalization_enabled=? WHERE user_id=?",
          request.personalizationEnabled(),
          user);
    changed(user, state, "UPDATE", request.feature() == null ? null : request.feature().key());
    memories.synchronize(user);
    return view(user);
  }

  void putExplicit(long user, ProfileRequests.Feature feature) {
    validateFeature(feature);
    String scene = Objects.requireNonNullElse(feature.scene(), "ALL");
    String featureId =
        PersonalizationStore.stableId(
            user + ":EXPLICIT:" + feature.key() + ":" + feature.value() + ":" + scene);
    store.update(
        "UPDATE profile_suppressions SET blocked=FALSE,after_seq=? WHERE user_id=? AND"
            + " scope='FEATURE' AND feature_key=? AND feature_value=? AND scene=?",
        store.boundary(user),
        user,
        feature.key(),
        feature.value(),
        scene);
    // Scalar preferences have one explicit value per scene; exclusions may contain several values.
    if (!"EXCLUDE_INGREDIENT".equals(feature.key())) {
      store.update(
          "DELETE FROM memory_items WHERE user_id=? AND source_type='FEATURE' AND source_id"
              + " IN(SELECT id FROM profile_features WHERE user_id=? AND feature_key=? AND scene=?"
              + " AND source_type='EXPLICIT')",
          user,
          user,
          feature.key(),
          scene);
      store.update(
          "DELETE FROM profile_features WHERE user_id=? AND feature_key=? AND scene=? AND"
              + " source_type='EXPLICIT'",
          user,
          feature.key(),
          scene);
    }
    store.update(
        "INSERT INTO"
            + " profile_features(id,user_id,feature_key,feature_value,scene,source_type,score,confidence,evidence_count,observed_at)"
            + " VALUES(?,?,?,?,?,'EXPLICIT',1,1,1,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE"
            + " active=TRUE,observed_at=UTC_TIMESTAMP(6)",
        featureId,
        user,
        feature.key(),
        feature.value(),
        scene);
    store.update(
        "INSERT IGNORE INTO"
            + " profile_feature_evidence(feature_id,source_type,source_id,contribution,occurred_at)"
            + " VALUES(?,'USER_SETTING',?,1,UTC_TIMESTAMP(6))",
        featureId,
        PersonalizationStore.stableId(
            user + ":setting:" + (n(store.state(user, false), "control_revision") + 1)));
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> forget(long user, String featureId, long revision) {
    db.lockUser(user);
    var state = store.state(user, true);
    checkRevision(state, revision);
    var feature =
        store.one("SELECT * FROM profile_features WHERE id=? AND user_id=?", featureId, user);
    if (feature == null) throw new ApiException(404, "PREFERENCE_NOT_FOUND", "该偏好不存在");
    String key = s(feature, "feature_key"),
        value = s(feature, "feature_value"),
        scene = s(feature, "scene");
    suppress(user, "FEATURE", key, value, scene, true);
    store.update(
        "DELETE FROM memory_items WHERE user_id=? AND source_type='FEATURE' AND source_id IN(SELECT"
            + " id FROM profile_features WHERE user_id=? AND feature_key=? AND feature_value=? AND"
            + " (?='ALL' OR scene=?))",
        user,
        user,
        key,
        value,
        scene,
        scene);
    store.update(
        "DELETE FROM profile_features WHERE user_id=? AND feature_key=? AND feature_value=? AND"
            + " (?='ALL' OR scene=?)",
        user,
        key,
        value,
        scene,
        scene);
    changed(user, state, "FORGET", key);
    return view(user);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> reset(long user, long revision) {
    db.lockUser(user);
    var state = store.state(user, true);
    checkRevision(state, revision);
    store.update("DELETE FROM memory_items WHERE user_id=?", user);
    store.update("DELETE FROM profile_features WHERE user_id=?", user);
    store.update(
        "UPDATE user_profile_state SET"
            + " learning_enabled=FALSE,learning_after_seq=?,learning_until_seq=? WHERE user_id=?",
        store.boundary(user),
        store.boundary(user),
        user);
    changed(user, state, "RESET", null);
    return view(user);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> relearn(long user, ProfileRequests.Relearn request) {
    db.lockUser(user);
    var state = store.state(user, true);
    checkRevision(state, request.revision());
    String scene = Objects.requireNonNullElse(request.scene(), "ALL");
    int count =
        store.update(
            "UPDATE profile_suppressions SET blocked=FALSE,after_seq=? WHERE user_id=? AND"
                + " scope='FEATURE' AND feature_key=? AND feature_value=? AND scene=?",
            store.boundary(user),
            user,
            request.key(),
            request.value(),
            scene);
    require(count > 0, "PREFERENCE_NOT_FOUND", "没有对应的已忘记偏好");
    changed(user, state, "RELEARN", request.key());
    return view(user);
  }

  void suppress(long user, String scope, String key, String value, String scene, boolean blocked) {
    store.update(
        "INSERT INTO"
            + " profile_suppressions(user_id,scope,feature_key,feature_value,scene,blocked,after_seq)"
            + " VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE"
            + " blocked=VALUES(blocked),after_seq=VALUES(after_seq)",
        user,
        scope,
        key,
        value,
        scene,
        blocked,
        store.boundary(user));
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> forgetMemory(long user, String memoryId, long revision) {
    db.lockUser(user);
    var state = store.state(user, true);
    checkRevision(state, revision);
    var memory = store.one("SELECT * FROM memory_items WHERE id=? AND user_id=?", memoryId, user);
    if (memory == null) throw new ApiException(404, "MEMORY_NOT_FOUND", "记忆不存在");
    if ("FEATURE".equals(s(memory, "source_type")))
      return forget(user, s(memory, "source_id"), revision);
    suppress(user, "MEMORY", "ORDER", s(memory, "source_id"), "ALL", true);
    store.update("DELETE FROM memory_items WHERE id=? AND user_id=?", memoryId, user);
    changed(user, state, "FORGET_MEMORY", null);
    return view(user);
  }

  void checkRevision(Map<String, Object> state, long revision) {
    require(n(state, "control_revision") == revision, "PROFILE_CONFLICT", "偏好已更新，请读取最新内容后重试");
  }

  void changed(long user, Map<String, Object> state, String operation, String key) {
    long revision = n(state, "control_revision") + 1;
    store.update(
        "UPDATE preference_proposals SET state='STALE' WHERE user_id=? AND state='PENDING'", user);
    var active =
        store.list(
            "SELECT id,conversation_id FROM agent_runs WHERE user_id=? AND state"
                + " IN('QUEUED','RUNNING')",
            user);
    store.update(
        "UPDATE agent_runs SET"
            + " state='CANCELLED',lease_until=NULL,error_code='PROFILE_CHANGED',error_message='偏好已更新，请按新偏好重新发起推荐'"
            + " WHERE user_id=? AND state IN('QUEUED','RUNNING')",
        user);
    var cards =
        store.list(
            "SELECT id,run_id,conversation_id FROM agent_cards WHERE user_id=? AND state='QUOTED'"
                + " AND order_id IS NULL",
            user);
    store.update(
        "UPDATE agent_cards SET state='SUPERSEDED',revision=revision+1 WHERE user_id=? AND"
            + " state='QUOTED' AND order_id IS NULL",
        user);
    for (var r : active)
      agent.event(
          s(r, "conversation_id"),
          s(r, "id"),
          "run.state",
          map("runId", s(r, "id"), "state", "CANCELLED", "message", "偏好已更新，请重新发起推荐"));
    for (var card : cards)
      agent.event(
          s(card, "conversation_id"),
          s(card, "run_id"),
          "profile.changed",
          map("revision", revision, "cardId", s(card, "id")));
    long history =
        n(
            store.one(
                "SELECT COALESCE(MAX(e.id),0) last_id FROM agent_events e JOIN agent_conversations"
                    + " c ON c.id=e.conversation_id WHERE c.user_id=?",
                user),
            "last_id");
    store.update(
        "UPDATE user_profile_state SET"
            + " control_revision=?,history_after_event_id=?,updated_at=UTC_TIMESTAMP(6) WHERE"
            + " user_id=?",
        revision,
        history,
        user);
    store.update(
        "INSERT INTO profile_revisions(user_id,revision,operation,affected_key,boundary_seq)"
            + " VALUES(?,?,?,?,?)",
        user,
        revision,
        operation,
        key,
        store.boundary(user));
  }
}
