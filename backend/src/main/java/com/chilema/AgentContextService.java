package com.chilema;

import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AgentContextService {
  private final AgentStore agent;
  private final PersonalizationStore profiles;
  private final PreferenceResolutionService preferences;
  private final SkillRegistry skills;
  private final MemoryService memories;

  public AgentContextService(
      AgentStore agent,
      PersonalizationStore profiles,
      PreferenceResolutionService preferences,
      SkillRegistry skills,
      MemoryService memories) {
    this.agent = agent;
    this.profiles = profiles;
    this.preferences = preferences;
    this.skills = skills;
    this.memories = memories;
  }

  @Transactional
  public Map<String, Object> current(String runId, long lease) {
    var run = agent.activeRun(runId, lease);
    skills.checkStable(runId);
    long user = n(run, "user_id");
    var state = profiles.state(user, false);
    return map(
        "profileRevision",
        n(state, "control_revision"),
        "personalizationEnabled",
        bool(state, "personalization_enabled"),
        "constraints",
        preferences.resolve(user, agent.constraints(s(run, "conversation_id"))),
        "skills",
        skills.catalog(),
        "loadedSkillIds",
        skills.loadedIds(runId),
        "memoryAvailable",
        bool(state, "personalization_enabled") && !memories.list(user).isEmpty());
  }
}
