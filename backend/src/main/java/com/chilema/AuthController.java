package com.chilema;

import static com.chilema.Data.*;

import jakarta.servlet.http.*;
import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class AuthController {
  private final AccountService accounts;
  private final SessionService sessions;
  private final MerchantOnboardingService merchants;
  private final RequestLimiter limiter;

  public AuthController(
      AccountService accounts,
      SessionService sessions,
      MerchantOnboardingService merchants,
      RequestLimiter limiter) {
    this.accounts = accounts;
    this.sessions = sessions;
    this.merchants = merchants;
    this.limiter = limiter;
  }

  @GetMapping("/auth/csrf")
  Object csrf(CsrfToken token) {
    return map("token", token.getToken(), "headerName", token.getHeaderName());
  }

  @PostMapping("/auth/registrations")
  ResponseEntity<?> register(
      @RequestBody Map<String, Object> input,
      HttpServletRequest request,
      HttpServletResponse response) {
    return register(input, false, false, request, response);
  }

  @PostMapping("/auth/merchant-registrations")
  ResponseEntity<?> registerMerchant(
      @RequestBody Map<String, Object> input,
      HttpServletRequest request,
      HttpServletResponse response) {
    return register(input, true, false, request, response);
  }

  @PostMapping("/auth/rider-registrations")
  ResponseEntity<?> registerRider(
      @RequestBody Map<String, Object> input,
      HttpServletRequest request,
      HttpServletResponse response) {
    return register(input, false, true, request, response);
  }

  private ResponseEntity<?> register(
      Map<String, Object> values,
      boolean merchant,
      boolean rider,
      HttpServletRequest request,
      HttpServletResponse response) {
    limiter.registration(request.getRemoteAddr());
    var input = AuthRequests.registration(values, merchant);
    long user;
    try {
      user = accounts.register(input, accounts.encode(input.password()), rider);
    } catch (DuplicateKeyException conflict) {
      // Service transaction has rolled back before interpreting a username race.
      if (accounts.usernameExists(input.username()))
        throw new ApiException(409, "USERNAME_TAKEN", "账号已存在；如果刚才已注册，请直接登录");
      throw conflict;
    }
    var issued = sessions.issue(user, sessions.current(request), false);
    sessions.write(issued, request, response);
    return ResponseEntity.status(HttpStatus.CREATED).body(issued.user());
  }

  @PostMapping("/me/merchant-onboarding")
  ResponseEntity<?> open(
      @AuthenticationPrincipal SecurityConfig.User user,
      @RequestBody Map<String, Object> input,
      HttpServletRequest request,
      HttpServletResponse response) {
    limiter.onboarding(user.id());
    var result = merchants.open(user.id(), AuthRequests.onboarding(input));
    var issued = sessions.issue(user.id(), sessions.current(request), false);
    sessions.write(issued, request, response);
    return ResponseEntity.status(result.created() ? 201 : 200).body(issued.user());
  }

  @PostMapping("/auth/sessions")
  Object login(
      @Valid @RequestBody Requests.Login input,
      HttpServletRequest request,
      HttpServletResponse response) {
    limiter.login(request.getRemoteAddr());
    long user = sessions.authenticate(input.username(), input.password());
    var issued = sessions.issue(user, sessions.current(request), false);
    sessions.write(issued, request, response);
    return issued.user();
  }

  @GetMapping("/auth/session")
  Object current(@AuthenticationPrincipal SecurityConfig.User user, HttpServletResponse response) {
    response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
    return user;
  }

  @DeleteMapping("/auth/sessions/current")
  Object logout(HttpServletRequest request, HttpServletResponse response) {
    sessions.revoke(sessions.current(request));
    sessions.clear(request, response);
    return map("ok", true);
  }
}
