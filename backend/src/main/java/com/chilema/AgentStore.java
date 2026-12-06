package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class AgentStore {
  private final JdbcTemplate jdbc;
  private final Json json;
  private final Db db;
  private final PersonalizationStore profiles;

  public AgentStore(JdbcTemplate jdbc, Json json, Db db, PersonalizationStore profiles) {
    this.jdbc = jdbc;
    this.json = json;
    this.db = db;
    this.profiles = profiles;
  }

  public JdbcTemplate jdbc() {
    return jdbc;
  }

  long profileRevision(long user) {
    return n(profiles.state(user, false), "control_revision");
  }

  Map<String, Object> one(String sql, Object... args) {
    var rows = jdbc.queryForList(sql, args);
    return rows.isEmpty() ? null : rows.getFirst();
  }

  Map<String, Object> conversation(long user, String id) {
    var row = one("SELECT * FROM agent_conversations WHERE id=? AND user_id=?", id, user);
    if (row == null) throw new ApiException(404, "CONVERSATION_NOT_FOUND", "会话不存在");
    return row;
  }

  Map<String, Object> run(String id) {
    var row = one("SELECT * FROM agent_runs WHERE id=?", id);
    if (row == null) throw new ApiException(404, "RUN_NOT_FOUND", "任务不存在");
    return row;
  }

  Map<String, Object> activeRun(String id, long lease) {
    var row = leasedRun(id, lease);
    require(time(row, "deadline_at").isAfter(db.now()), "RUN_TIMEOUT", "选餐任务已超时");
    return row;
  }

  Map<String, Object> leasedRun(String id, long lease) {
    var row = one("SELECT * FROM agent_runs WHERE id=? FOR UPDATE", id);
    require(
        row != null
            && "RUNNING".equals(s(row, "state"))
            && n(row, "lease_version") == lease
            && time(row, "lease_until") != null
            && time(row, "lease_until").isAfter(db.now()),
        "RUN_NO_LONGER_ACTIVE",
        "任务已停止或由新的执行器接手");
    var conversation = conversation(n(row, "user_id"), s(row, "conversation_id"));
    require(
        n(row, "profile_revision")
            == n(profiles.state(n(row, "user_id"), false), "control_revision"),
        "PROFILE_CHANGED",
        "偏好已更新，请按新偏好重新发起推荐");
    require(
        n(conversation, "revision") == n(row, "conversation_revision"),
        "RUN_SUPERSEDED",
        "用户已发出新的请求");
    return row;
  }

  Map<String, Object> constraints(String conversation) {
    var row =
        one(
            "SELECT budget,constraints_version,meal_constraints FROM agent_conversations WHERE"
                + " id=?",
            conversation);
    var result = map("budget", row.get("budget"), "version", n(row, "constraints_version"));
    if (row.get("meal_constraints") != null) result.putAll(json.read(s(row, "meal_constraints")));
    return result;
  }

  void timeout(Map<String, Object> run) {
    if (jdbc.update(
            "UPDATE agent_runs SET"
                + " state='FAILED',lease_until=NULL,error_code='RUN_TIMEOUT',error_message='选餐任务已超时，可调整条件后重试'"
                + " WHERE id=? AND state='RUNNING' AND deadline_at<=UTC_TIMESTAMP(6)",
            s(run, "id"))
        == 1)
      event(
          s(run, "conversation_id"),
          s(run, "id"),
          "run.state",
          map("runId", s(run, "id"), "state", "FAILED", "message", "选餐任务已超时，可调整条件后重试"));
  }

  void event(String conversation, String run, String type, Object payload) {
    jdbc.update(
        "INSERT INTO agent_events(conversation_id,run_id,event_type,payload) VALUES(?,?,?,?)",
        conversation,
        run,
        type,
        json.write(payload));
    jdbc.update(
        "UPDATE agent_conversations SET updated_at=UTC_TIMESTAMP(6) WHERE id=?", conversation);
  }

  List<Map<String, Object>> events(long user, String conversation, long after) {
    conversation(user, conversation);
    return jdbc
        .queryForList(
            "SELECT id,run_id,event_type,CAST(payload AS CHAR) payload,created_at FROM agent_events"
                + " WHERE conversation_id=? AND id>? ORDER BY id LIMIT 200",
            conversation,
            after)
        .stream()
        .map(
            r ->
                map(
                    "seq",
                    n(r, "id"),
                    "runId",
                    s(r, "run_id"),
                    "type",
                    s(r, "event_type"),
                    "data",
                    json.read(s(r, "payload")),
                    "at",
                    iso(r, "created_at")))
        .toList();
  }
}
