package com.chilema;

import static com.chilema.Data.*;

import jakarta.servlet.http.*;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SessionService {
  private final Db db;
  private final PasswordEncoder encoder;
  private final CsrfTokenRepository csrf;
  private final String cookieName;
  private final boolean secure;
  private final SecureRandom random = new SecureRandom();

  public record Issued(SecurityConfig.User user, String token) {
    @Override
    public String toString() {
      return "Issued[user=" + user.id() + "]";
    }
  }

  public SessionService(
      Db db,
      PasswordEncoder encoder,
      CsrfTokenRepository csrf,
      @Value("${chilema.session-cookie}") String cookieName,
      @Value("${chilema.secure-cookie}") boolean secure) {
    this.db = db;
    this.encoder = encoder;
    this.csrf = csrf;
    this.cookieName = cookieName;
    this.secure = secure;
  }

  public long authenticate(String username, String password) {
    var row = db.userByName(AuthRequests.username(username));
    if (row == null || !matches(password, s(row, "password_hash")))
      throw new ApiException(401, "BAD_CREDENTIALS", "账号或密码不正确");
    return n(row, "id");
  }

  public boolean matches(String password, String encoded) {
    try {
      return encoder.matches(password, encoded);
    } catch (IllegalArgumentException invalid) {
      return false;
    }
  }

  @Transactional
  public Issued issue(long user, String previous, boolean revokeOthers) {
    // Account lock serializes privilege changes and session issuance.
    db.lockUser(user);
    if (revokeOthers) db.deleteUserSessions(user);
    else if (previous != null) db.deleteSession(hash(previous));
    byte[] bytes = new byte[32];
    random.nextBytes(bytes);
    String token = HexFormat.of().formatHex(bytes);
    db.session(hash(token), user);
    return new Issued(view(user), token);
  }

  public SecurityConfig.User view(long user) {
    var row = db.user(user);
    String role = s(row, "role");
    return new SecurityConfig.User(
        user,
        s(row, "username"),
        s(row, "display_name"),
        role,
        "MERCHANT".equals(role) ? db.merchantStoreIds(user) : List.of(),
        db.isRider(user));
  }

  public String current(HttpServletRequest request) {
    return SecurityConfig.cookie(request, cookieName);
  }

  public void write(Issued issued, HttpServletRequest request, HttpServletResponse response) {
    csrf.saveToken(null, request, response);
    response.addHeader(HttpHeaders.SET_COOKIE, cookie(issued.token(), Duration.ofDays(7)));
    response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
  }

  @Transactional
  public void revoke(String token) {
    if (token != null) db.deleteSession(hash(token));
  }

  public void clear(HttpServletRequest request, HttpServletResponse response) {
    csrf.saveToken(null, request, response);
    response.addHeader(HttpHeaders.SET_COOKIE, cookie("", Duration.ZERO));
    response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
  }

  private String cookie(String token, Duration age) {
    return ResponseCookie.from(cookieName, token)
        .httpOnly(true)
        .secure(secure)
        .sameSite("Lax")
        .path("/")
        .maxAge(age)
        .build()
        .toString();
  }
}
