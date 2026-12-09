package com.chilema;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;

public final class Requests {
  private Requests() {}

  public record Login(
      @NotBlank @Size(max = 64) String username, @NotBlank @Size(max = 100) String password) {}

  public record CartChange(
      @Min(0) long version,
      @Positive long skuId,
      @Min(0) @Max(99) int quantity,
      @Size(max = 160) String note,
      boolean replaceStore) {}

  public record CreateAddress(
      @NotBlank @Size(max = 32) String label,
      @NotBlank @Size(max = 64) String recipient,
      @NotBlank @Size(max = 240) String detail,
      boolean isDefault) {}

  public record UpdateAddress(
      @NotBlank @Size(max = 32) String label,
      @NotBlank @Size(max = 64) String recipient,
      @NotBlank @Size(max = 240) String detail,
      Boolean isDefault) {}

  public record Quote(@Positive long addressId, Long couponId) {}

  public record PlaceOrder(
      @NotBlank @Pattern(regexp = "[0-9a-f\\-]{36}") String quoteId, @Min(0) long cartVersion) {}

  public record Behavior(
      @NotNull UUID eventId,
      @NotBlank @Pattern(regexp = "EXPOSURE|CLICK|VIEW") String type,
      @Positive long productId,
      @NotBlank @Size(max = 80) String requestId,
      @Min(0) int position,
      @NotBlank @Size(max = 60) String scene,
      @Min(0) @Max(10000000) long price,
      @NotNull java.time.Instant occurredAt) {}

  public record BehaviorBatch(@NotEmpty @Size(max = 50) List<@Valid Behavior> events) {}
}
