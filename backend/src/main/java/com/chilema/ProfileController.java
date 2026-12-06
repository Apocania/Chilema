package com.chilema;

import jakarta.validation.Valid;
import java.util.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ProfileController {
  private final ProfileService profiles;
  private final RecommendationService recommendations;
  private final MemoryService memories;

  public ProfileController(
      ProfileService profiles, RecommendationService recommendations, MemoryService memories) {
    this.profiles = profiles;
    this.recommendations = recommendations;
    this.memories = memories;
  }

  @GetMapping("/me/profile")
  Object view(@AuthenticationPrincipal SecurityConfig.User user) {
    return profiles.view(user.id());
  }

  @PatchMapping("/me/profile")
  Object patch(
      @AuthenticationPrincipal SecurityConfig.User user,
      @Valid @RequestBody ProfileRequests.Patch request) {
    return profiles.patch(user.id(), request);
  }

  @DeleteMapping("/me/profile/features/{id}")
  Object forget(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @RequestParam long revision) {
    return profiles.forget(user.id(), id, revision);
  }

  @PostMapping("/me/profile/reset")
  Object reset(
      @AuthenticationPrincipal SecurityConfig.User user,
      @Valid @RequestBody ProfileRequests.Revision request) {
    return profiles.reset(user.id(), request.revision());
  }

  @PostMapping("/me/profile/relearn")
  Object relearn(
      @AuthenticationPrincipal SecurityConfig.User user,
      @Valid @RequestBody ProfileRequests.Relearn request) {
    return profiles.relearn(user.id(), request);
  }

  @GetMapping("/recommendations")
  Object recommendations(
      @AuthenticationPrincipal SecurityConfig.User user,
      @RequestParam(defaultValue = "") String query,
      @RequestParam(defaultValue = "6") int limit) {
    return recommendations.recommend(user.id(), Map.of(), query, limit);
  }

  @GetMapping("/me/memories")
  Object memories(@AuthenticationPrincipal SecurityConfig.User user) {
    return memories.list(user.id());
  }

  @DeleteMapping("/me/memories/{id}")
  Object forgetMemory(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String id,
      @RequestParam long revision) {
    return profiles.forgetMemory(user.id(), id, revision);
  }
}
