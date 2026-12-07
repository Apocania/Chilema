package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Models propose; an authenticated user confirms. An old idempotent replay never reapplies. */
@Service
public class PreferenceProposalService {
  private final PersonalizationStore store;
  private final AgentStore agent;
  private final ProfileService profiles;
  private final Db db;

  public PreferenceProposalService(
      PersonalizationStore store, AgentStore agent, ProfileService profiles, Db db) {
    this.store = store;
    this.agent = agent;
    this.profiles = profiles;
    this.db = db;
  }

  public Map<String, Object> propose(Map<String, Object> run, Map<String, Object> arguments) {
    long user = n(run, "user_id");
    var feature =
        new ProfileRequests.Feature(
            s(arguments, "key"), s(arguments, "value"), s(arguments, "scene"));
    profiles.validateFeature(feature);
    var source =
        store.one(
            "SELECT id FROM agent_events WHERE run_id=? AND event_type='message' AND"
                + " JSON_UNQUOTE(JSON_EXTRACT(payload,'$.role'))='user' ORDER BY id DESC LIMIT 1",
            s(run, "id"));
    require(source != null, "INVALID_PROPOSAL", "本轮没有可引用的用户消息");
    String scene = Objects.requireNonNullElse(feature.scene(), "ALL");
    var previous =
        store.one(
            "SELECT * FROM preference_proposals WHERE user_id=? AND source_message_id=? AND"
                + " feature_key=? AND feature_value=? AND scene=?",
            user,
            n(source, "id"),
            feature.key(),
            feature.value(),
            scene);
    if (previous != null) return view(previous);
    String id = id();
    store.update(
        "INSERT INTO"
            + " preference_proposals(id,user_id,run_id,source_message_id,feature_key,feature_value,scene,base_revision,expires_at)"
            + " VALUES(?,?,?,?,?,?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 15 MINUTE))",
        id,
        user,
        s(run, "id"),
        n(source, "id"),
        feature.key(),
        feature.value(),
        scene,
        n(run, "profile_revision"));
    var result = view(store.one("SELECT * FROM preference_proposals WHERE id=?", id));
    agent.event(
        s(run, "conversation_id"), s(run, "id"), "preference.proposed", map("proposal", result));
    return result;
  }

  public List<Map<String, Object>> list(long user, String conversation) {
    agent.conversation(user, conversation);
    return store
        .list(
            "SELECT p.* FROM preference_proposals p JOIN agent_runs r ON r.id=p.run_id"
                + " WHERE p.user_id=? AND r.conversation_id=? ORDER BY p.created_at,p.id",
            user,
            conversation)
        .stream()
        .map(this::view)
        .toList();
  }

  private Map<String, Object> view(Map<String, Object> row) {
    String state = s(row, "state");
    if ("PENDING".equals(state) && !time(row, "expires_at").isAfter(db.now())) state = "EXPIRED";
    return map(
        "id",
        s(row, "id"),
        "key",
        s(row, "feature_key"),
        "value",
        s(row, "feature_value"),
        "scene",
        s(row, "scene"),
        "revision",
        n(row, "base_revision"),
        "status",
        state,
        "expiresAt",
        iso(row, "expires_at"),
        "sourceMessageId",
        n(row, "source_message_id"));
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> confirm(long user, String id, long revision, String key) {
    require(
        key != null && key.matches("[A-Za-z0-9_\\-]{8,100}"),
        "IDEMPOTENCY_KEY_REQUIRED",
        "请提供有效确认请求键");
    db.lockUser(user);
    var state = store.state(user, true);
    var row =
        store.one(
            "SELECT * FROM preference_proposals WHERE id=? AND user_id=? FOR UPDATE", id, user);
    if (row == null) throw new ApiException(404, "PROPOSAL_NOT_FOUND", "偏好提案不存在");
    var existing =
        store.one(
            "SELECT id FROM preference_proposals WHERE user_id=? AND confirmation_key=?",
            user,
            key);
    require(
        existing == null || id.equals(s(existing, "id")), "IDEMPOTENCY_CONFLICT", "该确认请求键已经用于其他提案");
    if ("CONFIRMED".equals(s(row, "state"))) return view(row);
    require("PENDING".equals(s(row, "state")), "PROPOSAL_NOT_ACTIVE", "提案已失效或被忽略");
    require(time(row, "expires_at").isAfter(db.now()), "PROPOSAL_EXPIRED", "提案已过期，请重新确认偏好内容");
    require(
        n(row, "base_revision") == revision && n(state, "control_revision") == revision,
        "PROFILE_CONFLICT",
        "偏好已变化，请核对后重新提案");
    var feature =
        new ProfileRequests.Feature(
            s(row, "feature_key"), s(row, "feature_value"), s(row, "scene"));
    profiles.patch(user, new ProfileRequests.Patch(revision, feature, null, null));
    String featureId =
        PersonalizationStore.stableId(
            user + ":EXPLICIT:" + feature.key() + ":" + feature.value() + ":" + feature.scene());
    store.update("DELETE FROM profile_feature_evidence WHERE feature_id=?", featureId);
    store.update(
        "INSERT INTO"
            + " profile_feature_evidence(feature_id,source_type,source_id,contribution,occurred_at)"
            + " VALUES(?,'PROPOSAL',?,1,UTC_TIMESTAMP(6))",
        featureId,
        id);
    store.update(
        "UPDATE preference_proposals SET state='CONFIRMED',confirmation_key=? WHERE id=?", key, id);
    publish(row, "CONFIRMED");
    return view(store.one("SELECT * FROM preference_proposals WHERE id=?", id));
  }

  @Transactional
  public Map<String, Object> dismiss(long user, String id) {
    db.lockUser(user);
    var row =
        store.one(
            "SELECT * FROM preference_proposals WHERE id=? AND user_id=? FOR UPDATE", id, user);
    if (row == null) throw new ApiException(404, "PROPOSAL_NOT_FOUND", "偏好提案不存在");
    require(
        !"CONFIRMED".equals(s(row, "state")), "PROPOSAL_ALREADY_CONFIRMED", "该提案已经确认，可以在我的偏好中修改");
    store.update("UPDATE preference_proposals SET state='DISMISSED' WHERE id=?", id);
    publish(row, "DISMISSED");
    return view(store.one("SELECT * FROM preference_proposals WHERE id=?", id));
  }

  private void publish(Map<String, Object> row, String status) {
    var run = agent.run(s(row, "run_id"));
    var changed = new LinkedHashMap<>(row);
    changed.put("state", status);
    agent.event(
        s(run, "conversation_id"),
        s(run, "id"),
        "preference.updated",
        map("proposal", view(changed)));
  }
}
