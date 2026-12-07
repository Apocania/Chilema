package com.chilema;

import static com.chilema.Data.*;

import jakarta.validation.Valid;
import java.util.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/v1/agent")
public class AgentConversationController {
  private final AgentRunService runs;
  private final AgentStore store;
  private final AgentCardService cards;
  private final AgentEventStreams streams;
  private final AgentCheckoutService checkout;
  private final PreferenceProposalService proposals;

  public AgentConversationController(
      AgentRunService runs,
      AgentStore store,
      AgentCardService cards,
      AgentEventStreams streams,
      AgentCheckoutService checkout,
      PreferenceProposalService proposals) {
    this.runs = runs;
    this.store = store;
    this.cards = cards;
    this.streams = streams;
    this.checkout = checkout;
    this.proposals = proposals;
  }

  @GetMapping("/conversations")
  Object list(@AuthenticationPrincipal SecurityConfig.User user) {
    return runs.list(user.id());
  }

  @PostMapping("/conversations")
  Object create(
      @AuthenticationPrincipal SecurityConfig.User user,
      @Valid @RequestBody AgentRequests.Conversation input) {
    return runs.create(user.id(), input.id());
  }

  @GetMapping("/conversations/{id}")
  Object get(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable String id) {
    var conversation = store.conversation(user.id(), id);
    var latest =
        store.one(
            "SELECT * FROM agent_runs WHERE conversation_id=? ORDER BY created_at DESC LIMIT 1",
            id);
    return map(
        "id",
        id,
        "title",
        s(conversation, "title"),
        "events",
        store.events(user.id(), id, 0),
        "cards",
        cards.list(user.id(), id),
        "constraints",
        store.constraints(id),
        "proposals",
        proposals.list(user.id(), id),
        "run",
        latest == null ? null : runs.view(latest));
  }

  @PostMapping("/conversations/{id}/messages")
  Object message(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @Valid @RequestBody AgentRequests.Message input) {
    return runs.message(user.id(), id, input);
  }

  @PostMapping("/conversations/{id}/cancel")
  Object cancel(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable String id) {
    runs.cancel(user.id(), id);
    return map("cancelled", true);
  }

  @GetMapping("/conversations/{id}/events")
  Object events(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @RequestParam(defaultValue = "0") long after) {
    return store.events(user.id(), id, after);
  }

  @GetMapping(value = "/conversations/{id}/stream", produces = "text/event-stream")
  SseEmitter stream(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @RequestParam(defaultValue = "0") long after,
      @RequestHeader(value = "Last-Event-ID", required = false) String last) {
    if (last != null)
      try {
        after = Long.parseLong(last);
      } catch (NumberFormatException e) {
        throw new ApiException(400, "INVALID_CURSOR", "事件游标无效");
      }
    return streams.open(user.id(), id, after);
  }

  @GetMapping("/cards/{id}")
  Object card(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable String id) {
    return cards.view(user.id(), id);
  }

  @PostMapping("/cards/{id}/refresh")
  Object refresh(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @Valid @RequestBody AgentRequests.Checkout input) {
    return cards.refresh(user.id(), id, input.cardRevision());
  }

  @PostMapping("/cards/{id}/checkout")
  Object checkout(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @RequestHeader(value = "Idempotency-Key", required = false) String key,
      @Valid @RequestBody AgentRequests.Checkout input) {
    return checkout.checkout(user.id(), id, input.cardRevision(), key);
  }
}
