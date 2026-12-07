package com.chilema;

import static com.chilema.Data.*;

import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

/** Application-owned skill IDs only; no paths, scripts, URLs or dynamic installation. */
@Component
public class SkillRegistry {
  private record Skill(String id, String description, String version, String hash, String body) {}

  private final Map<String, Skill> skills = new LinkedHashMap<>();
  private final PersonalizationStore store;
  private final AgentStore agent;

  public SkillRegistry(PersonalizationStore store, AgentStore agent) throws java.io.IOException {
    this.store = store;
    this.agent = agent;
    for (String id : List.of("meal-selection", "coupon-selection")) {
      String text =
          new ClassPathResource("skills/" + id + "/SKILL.md")
              .getContentAsString(StandardCharsets.UTF_8)
              .replace("\r\n", "\n");
      if (text.length() > 32000 || !text.startsWith("---\n"))
        throw new IllegalStateException("Invalid skill package");
      int boundary = text.indexOf("\n---\n", 4);
      if (boundary < 0) throw new IllegalStateException("Invalid skill frontmatter");
      var options = new LoaderOptions();
      options.setMaxAliasesForCollections(0);
      options.setCodePointLimit(5000);
      Map<String, Object> metadata =
          new Yaml(new SafeConstructor(options)).load(text.substring(4, boundary));
      @SuppressWarnings("unchecked")
      var extra = (Map<String, Object>) metadata.get("metadata");
      String name = s(metadata, "name"),
          description = s(metadata, "description"),
          version = extra == null ? null : s(extra, "version");
      if (!id.equals(name)
          || description == null
          || description.isBlank()
          || description.length() > 1024
          || version == null
          || version.length() > 40) throw new IllegalStateException("Invalid skill metadata");
      skills.put(
          id,
          new Skill(id, description, version, hash(text), text.substring(boundary + 5).strip()));
    }
  }

  public List<Map<String, Object>> catalog() {
    return skills.values().stream()
        .map(
            s ->
                map("id", s.id, "description", s.description, "version", s.version, "hash", s.hash))
        .toList();
  }

  public Map<String, Object> load(Map<String, Object> run, String id, String purpose) {
    var skill = skills.get(id);
    if (skill == null) throw new ApiException(400, "SKILL_NOT_ALLOWED", "只能加载应用允许的技能");
    checkStable(s(run, "id"));
    var previous =
        store.one(
            "SELECT * FROM agent_skill_loads WHERE run_id=? AND skill_id=?", s(run, "id"), id);
    if (previous != null)
      return map(
          "skillId", id, "version", skill.version, "hash", skill.hash, "alreadyLoaded", true);
    store.update(
        "INSERT INTO agent_skill_loads(run_id,skill_id,version,content_hash,purpose)"
            + " VALUES(?,?,?,?,?)",
        s(run, "id"),
        id,
        skill.version,
        skill.hash,
        purpose);
    agent.event(
        s(run, "conversation_id"),
        s(run, "id"),
        "skill.loaded",
        map("skillId", id, "version", skill.version, "hash", skill.hash, "purpose", purpose));
    return map(
        "skillId",
        id,
        "version",
        skill.version,
        "hash",
        skill.hash,
        "instructions",
        skill.body,
        "alreadyLoaded",
        false);
  }

  public void require(Map<String, Object> run, String id) {
    checkStable(s(run, "id"));
    if (store.one(
            "SELECT skill_id FROM agent_skill_loads WHERE run_id=? AND skill_id=?",
            s(run, "id"),
            id)
        == null) throw new ApiException(400, "SKILL_REQUIRED", "此动作需要先加载 " + id + " 方法");
  }

  public void checkStable(String run) {
    for (var loaded : store.list("SELECT * FROM agent_skill_loads WHERE run_id=?", run)) {
      var current = skills.get(s(loaded, "skill_id"));
      if (current == null || !current.hash.equals(s(loaded, "content_hash")))
        throw new ApiException(409, "SKILL_VERSION_CHANGED", "技能版本已变化，请重新发起任务");
    }
  }

  public List<String> loadedIds(String run) {
    return store
        .list("SELECT skill_id FROM agent_skill_loads WHERE run_id=? ORDER BY skill_id", run)
        .stream()
        .map(r -> s(r, "skill_id"))
        .toList();
  }
}
