package com.chilema;

import jakarta.servlet.http.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class RiderController {
  public record Enroll(@NotBlank @Size(max = 100) String currentPassword) {
    @Override
    public String toString() {
      return "Enroll[redacted]";
    }
  }

  public record Availability(@NotNull Boolean acceptingTasks) {}

  public record Command(@NotNull @Positive Long expectedVersion, @Size(max = 200) String note) {}

  public record Settings(
      @NotBlank @Pattern(regexp = "RIDER") String deliveryMode,
      @Size(max = 200) String pickupPoint,
      @NotNull @Positive Long expectedVersion) {}

  private final DeliveryService delivery;
  private final MerchantService merchants;
  private final RequestLimiter limiter;
  private final SessionService sessions;

  public RiderController(
      DeliveryService delivery,
      MerchantService merchants,
      RequestLimiter limiter,
      SessionService sessions) {
    this.delivery = delivery;
    this.merchants = merchants;
    this.limiter = limiter;
    this.sessions = sessions;
  }

  @PostMapping("/me/rider-onboarding")
  ResponseEntity<?> enroll(
      @AuthenticationPrincipal SecurityConfig.User user,
      @Valid @RequestBody Enroll body,
      HttpServletRequest request,
      HttpServletResponse response) {
    limiter.riderOnboarding(user.id());
    boolean created = delivery.enroll(user.id(), body.currentPassword());
    var issued = sessions.issue(user.id(), sessions.current(request), false);
    sessions.write(issued, request, response);
    return ResponseEntity.status(created ? 201 : 200).body(issued.user());
  }

  @GetMapping("/rider/me")
  Object me(@AuthenticationPrincipal SecurityConfig.User user) {
    return delivery.profile(user.id());
  }

  @PatchMapping("/rider/me/availability")
  Object availability(
      @AuthenticationPrincipal SecurityConfig.User user, @Valid @RequestBody Availability input) {
    return delivery.availability(user.id(), input.acceptingTasks());
  }

  @GetMapping("/rider/tasks/current")
  Object current(@AuthenticationPrincipal SecurityConfig.User user) {
    return delivery.current(user.id());
  }

  @GetMapping("/rider/tasks/{list:available|history}")
  Object list(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable String list,
      @RequestParam(required = false) UUID cursor,
      @RequestParam(defaultValue = "all") String range) {
    boolean history = "history".equals(list);
    String filter = history && "today".equalsIgnoreCase(range) ? "today" : "all";
    return delivery.page(user.id(), history, cursor == null ? null : cursor.toString(), filter);
  }

  @PostMapping("/rider/tasks/{id}/{operation:claim|release|pickup|deliver|issues}")
  Object act(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable UUID id,
      @PathVariable String operation,
      @RequestHeader(value = "Idempotency-Key", required = false) String key,
      @Valid @RequestBody Command input) {
    var action =
        "issues".equals(operation)
            ? DeliveryService.Action.ISSUE
            : DeliveryService.Action.valueOf(operation.toUpperCase(Locale.ROOT));
    return delivery.act(
        user.id(), id.toString(), action, input.expectedVersion(), input.note(), key);
  }

  @PatchMapping("/merchant/stores/{storeId}/delivery-settings")
  Object settings(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @Valid @RequestBody Settings input) {
    return merchants.deliverySettings(
        user.id(), storeId, input.deliveryMode(), input.pickupPoint(), input.expectedVersion());
  }

  @PostMapping("/merchant/stores/{storeId}/orders/{orderId}/delivery-issues/{taskId}/resolve")
  Object resolve(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable UUID orderId,
      @PathVariable UUID taskId,
      @Valid @RequestBody Command input,
      @RequestHeader(value = "Idempotency-Key", required = false) String key) {
    return delivery.resolve(
        user.id(),
        storeId,
        orderId.toString(),
        taskId.toString(),
        input.expectedVersion(),
        input.note(),
        key);
  }
}
