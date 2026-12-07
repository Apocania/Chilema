package com.chilema;

import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/me/preference-proposals")
public class PreferenceProposalController {
  private final PreferenceProposalService proposals;

  public PreferenceProposalController(PreferenceProposalService proposals) {
    this.proposals = proposals;
  }

  @PostMapping("/{id}/confirm")
  Object confirm(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @RequestHeader(value = "Idempotency-Key", required = false) String key,
      @Valid @RequestBody ProfileRequests.Revision request) {
    return proposals.confirm(user.id(), id, request.revision(), key);
  }

  @PostMapping("/{id}/dismiss")
  Object dismiss(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable String id) {
    return proposals.dismiss(user.id(), id);
  }
}
