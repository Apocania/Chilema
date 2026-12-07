package com.chilema;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(
    name = "chilema.workers-enabled",
    havingValue = "true",
    matchIfMissing = true)
public class AgentRunSweeper {
  private final AgentRunService runs;

  public AgentRunSweeper(AgentRunService runs) {
    this.runs = runs;
  }

  @Scheduled(fixedDelay = 1000)
  public void expire() {
    runs.expireRuns();
  }
}
