package com.chilema;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;

public final class AgentRequests {
  private AgentRequests() {}

  public record Line(
      @Positive long skuId, @Min(1) @Max(99) int quantity, @NotNull @Size(max = 160) String note) {}

  public record Selection(
      @NotEmpty @Size(max = 20) List<@Valid Line> items,
      @Positive long addressId,
      @Positive Long couponId,
      @Min(0) Long budget) {}

  public record Present(
      @NotBlank @Pattern(regexp = "[0-9a-f\\-]{36}") String quoteId,
      @NotNull @Size(max = 1000) String reason) {}

  public record Tool(
      @Positive long leaseVersion,
      @NotBlank @Size(max = 100) String stepId,
      @NotBlank @Size(max = 80) String name,
      Object arguments) {}

  public record Constraints(@Min(0) Long budget) {}

  public record Message(
      @NotBlank @Size(max = 4000) String text,
      @NotBlank @Pattern(regexp = "[A-Za-z0-9_\\-]{8,100}") String requestKey,
      @Positive Long addressId) {}

  public record Lease(@Positive long leaseVersion) {}

  public record Checkout(@Positive long cardRevision) {}

  public record Conversation(@NotBlank @Pattern(regexp = "[0-9a-f\\-]{36}") String id) {}
}
