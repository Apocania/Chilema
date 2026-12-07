package com.chilema;

import jakarta.validation.Valid;
import java.util.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/agent-worker")
public class AgentWorkerController {
  private final AgentRunService runs;
  private final AgentToolService tools;
  private final AgentEventStreams streams;
  private final AgentContextService context;

  public AgentWorkerController(
      AgentRunService runs,
      AgentToolService tools,
      AgentEventStreams streams,
      AgentContextService context) {
    this.runs = runs;
    this.tools = tools;
    this.streams = streams;
    this.context = context;
  }

  @PostMapping("/runs/{id}/context")
  Object context(@PathVariable String id, @Valid @RequestBody AgentRequests.Lease lease) {
    return context.current(id, lease.leaseVersion());
  }

  @PostMapping("/claim")
  Object claim() {
    return runs.claim();
  }

  @PostMapping("/runs/{id}/heartbeat")
  Object heartbeat(@PathVariable String id, @Valid @RequestBody AgentRequests.Lease lease) {
    return runs.heartbeat(id, lease.leaseVersion());
  }

  @PostMapping("/runs/{id}/checkpoint")
  Object checkpoint(@PathVariable String id, @RequestBody Map<String, Object> input) {
    return runs.checkpoint(id, input);
  }

  @PostMapping("/runs/{id}/finish")
  Object finish(@PathVariable String id, @RequestBody Map<String, Object> input) {
    return runs.finish(id, input);
  }

  @PostMapping("/runs/{id}/tools")
  Object tool(@PathVariable String id, @Valid @RequestBody AgentRequests.Tool input) {
    return tools.execute(id, input);
  }

  @PostMapping("/runs/{id}/delta")
  Object delta(@PathVariable String id, @RequestBody Map<String, Object> input) {
    String conversation = runs.delta(id, input);
    streams.delta(
        conversation,
        Data.map("runId", id, "turn", Data.n(input, "turn"), "text", input.get("text")));
    return Data.map("sent", true);
  }
}
