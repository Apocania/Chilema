package com.chilema;

import static com.chilema.Data.*;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class PersonalizationStore {
  private final JdbcTemplate jdbc;

  public PersonalizationStore(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public Map<String, Object> one(String sql, Object... args) {
    var rows = jdbc.queryForList(sql, args);
    return rows.isEmpty() ? null : rows.getFirst();
  }

  public List<Map<String, Object>> list(String sql, Object... args) {
    return jdbc.queryForList(sql, args);
  }

  public int update(String sql, Object... args) {
    return jdbc.update(sql, args);
  }

  public Map<String, Object> state(long user, boolean lock) {
    // Existing read paths (including worker heartbeats) must not acquire a profile write lock.
    // Control operations lock profile -> run; a heartbeat already holds the run row.
    if (!lock) {
      var existing = one("SELECT * FROM user_profile_state WHERE user_id=?", user);
      if (existing != null) return existing;
    }
    update("INSERT IGNORE INTO user_profile_state(user_id) VALUES(?)", user);
    // Locking read also sees a concurrently initialized row beyond an older transaction snapshot.
    return one("SELECT * FROM user_profile_state WHERE user_id=? FOR UPDATE", user);
  }

  public List<Map<String, Object>> features(long user) {
    return list(
        "SELECT * FROM profile_features WHERE user_id=? AND active=TRUE AND (expires_at IS NULL OR"
            + " expires_at>UTC_TIMESTAMP(6)) ORDER BY source_type,feature_key,score DESC,id",
        user);
  }

  public long boundary(long user) {
    return n(
        one(
            "SELECT COALESCE(MAX(event_seq),0) boundary FROM behavior_events WHERE user_id=?",
            user),
        "boundary");
  }

  public boolean suppressed(
      long user, String scope, String key, String value, String scene, long eventSeq) {
    return list(
            "SELECT * FROM profile_suppressions WHERE user_id=? AND scope=? AND feature_key=?"
                + " AND feature_value=? AND scene IN('ALL',?)",
            user,
            scope,
            key,
            value,
            scene)
        .stream()
        .anyMatch(row -> bool(row, "blocked") || eventSeq <= n(row, "after_seq"));
  }

  public static String stableId(String text) {
    return UUID.nameUUIDFromBytes(text.getBytes(java.nio.charset.StandardCharsets.UTF_8))
        .toString();
  }
}
