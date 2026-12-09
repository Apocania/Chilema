package com.chilema;

import static com.chilema.Data.*;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.authentication.session.NullAuthenticatedSessionStrategy;
import org.springframework.security.web.csrf.*;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
public class SecurityConfig {
  public record User(
      long id,
      String username,
      String displayName,
      String role,
      List<Long> merchantStoreIds,
      boolean canDeliver) {
    public User(
        long id, String username, String displayName, String role, List<Long> merchantStoreIds) {
      this(id, username, displayName, role, merchantStoreIds, false);
    }

    public User(long id, String username, String displayName) {
      this(id, username, displayName, "CONSUMER", List.of());
    }
  }

  @Bean
  PasswordEncoder passwordEncoder() {
    return new BCryptPasswordEncoder();
  }

  @Bean
  CookieCsrfTokenRepository csrfTokenRepository(
      @Value("${chilema.csrf-cookie}") String cookieName) {
    var csrf = CookieCsrfTokenRepository.withHttpOnlyFalse();
    csrf.setCookiePath("/");
    csrf.setCookieName(cookieName);
    return csrf;
  }

  @Bean
  SecurityFilterChain security(
      HttpSecurity http,
      Db db,
      CookieCsrfTokenRepository csrf,
      @Value("${chilema.session-cookie}") String sessionCookie,
      @Value("${chilema.lab.enabled}") boolean labEnabled,
      @Value("${chilema.lab.token}") String labToken,
      @Value("${chilema.agent.admin-token:}") String agentAdminToken,
      @Value("${chilema.agent.worker-token:}") String agentWorkerToken)
      throws Exception {
    http.csrf(
            c ->
                c.csrfTokenRepository(csrf)
                    .ignoringRequestMatchers(
                        "/internal/lab/**", "/internal/agent-admin/**", "/internal/agent-worker/**")
                    .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler())
                    // Reconstructing authentication from our persisted cookie is not a new login.
                    // The login/logout endpoints explicitly rotate CSRF at the actual boundary.
                    .sessionAuthenticationStrategy(new NullAuthenticatedSessionStrategy()))
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(
            a ->
                a.dispatcherTypeMatchers(jakarta.servlet.DispatcherType.ASYNC)
                    .permitAll()
                    .requestMatchers("/internal/lab/**")
                    .hasAuthority("LAB")
                    .requestMatchers("/internal/agent-admin/**")
                    .hasAuthority("AGENT_ADMIN")
                    .requestMatchers("/internal/agent-worker/**")
                    .hasAuthority("AGENT_WORKER")
                    .requestMatchers("/api/v1/rider/**")
                    .hasRole("RIDER")
                    .requestMatchers("/api/v1/merchant/**")
                    .hasRole("MERCHANT")
                    .requestMatchers(
                        org.springframework.http.HttpMethod.DELETE, "/api/v1/auth/sessions/current")
                    .permitAll()
                    .requestMatchers(
                        "/api/v1/auth/csrf",
                        "/api/v1/auth/sessions",
                        "/api/v1/auth/registrations",
                        "/api/v1/auth/merchant-registrations",
                        "/api/v1/auth/rider-registrations",
                        "/actuator/health",
                        "/api/docs/**",
                        "/api/docs",
                        "/api/openapi/**",
                        "/swagger-ui/**")
                    .permitAll()
                    .requestMatchers(
                        org.springframework.http.HttpMethod.GET,
                        "/api/v1/stores/**",
                        "/api/v1/menu",
                        "/api/v1/meta")
                    .permitAll()
                    .anyRequest()
                    .authenticated())
        .exceptionHandling(
            e ->
                e.authenticationEntryPoint(
                        (req, res, ex) -> error(res, 401, "UNAUTHENTICATED", "请先登录"))
                    .accessDeniedHandler(
                        (req, res, ex) -> error(res, 403, "FORBIDDEN", "请求验证失败，请刷新后重试")))
        .addFilterBefore(
            new OncePerRequestFilter() {
              @Override
              protected void doFilterInternal(
                  HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                  throws ServletException, IOException {
                String authority = null;
                if (request.getRequestURI().startsWith("/internal/agent-admin/")
                    && secretMatches(agentAdminToken, request.getHeader("X-Agent-Admin")))
                  authority = "AGENT_ADMIN";
                if (request.getRequestURI().startsWith("/internal/agent-worker/")
                    && secretMatches(agentWorkerToken, request.getHeader("X-Agent-Worker")))
                  authority = "AGENT_WORKER";
                if (authority != null) {
                  SecurityContextHolder.getContext()
                      .setAuthentication(
                          new UsernamePasswordAuthenticationToken(
                              "agent-internal",
                              null,
                              List.of(new SimpleGrantedAuthority(authority))));
                  chain.doFilter(request, response);
                  return;
                }
                if (request.getRequestURI().startsWith("/internal/lab/")
                    && labEnabled
                    && !labToken.isBlank()
                    && java.security.MessageDigest.isEqual(
                        labToken.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                        java.util.Objects.toString(request.getHeader("X-Lab-Control"), "")
                            .getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                  SecurityContextHolder.getContext()
                      .setAuthentication(
                          new UsernamePasswordAuthenticationToken(
                              "local-control", null, List.of(new SimpleGrantedAuthority("LAB"))));
                  chain.doFilter(request, response);
                  return;
                }
                String token = cookie(request, sessionCookie);
                if (token != null && token.length() < 200) {
                  var u = db.sessionUser(hash(token));
                  if (u != null) {
                    long userId = n(u, "id");
                    String role = u.get("role") == null ? "CONSUMER" : s(u, "role");
                    List<Long> storeIds =
                        "MERCHANT".equals(role) ? db.merchantStoreIds(userId) : List.of();
                    boolean rider = db.isRider(userId);
                    var authorities = new java.util.ArrayList<SimpleGrantedAuthority>();
                    authorities.add(new SimpleGrantedAuthority("ROLE_CONSUMER"));
                    if ("MERCHANT".equals(role))
                      authorities.add(new SimpleGrantedAuthority("ROLE_MERCHANT"));
                    if (rider) authorities.add(new SimpleGrantedAuthority("ROLE_RIDER"));
                    request.setAttribute("chilema.userId", userId);
                    SecurityContextHolder.getContext()
                        .setAuthentication(
                            new UsernamePasswordAuthenticationToken(
                                new User(
                                    userId,
                                    s(u, "username"),
                                    s(u, "display_name"),
                                    role,
                                    storeIds,
                                    rider),
                                null,
                                authorities));
                  }
                }
                chain.doFilter(request, response);
              }
            },
            AnonymousAuthenticationFilter.class);
    return http.build();
  }

  static String cookie(HttpServletRequest request, String name) {
    if (request.getCookies() != null)
      for (var c : request.getCookies()) if (c.getName().equals(name)) return c.getValue();
    return null;
  }

  private static boolean secretMatches(String expected, String actual) {
    return !expected.isBlank()
        && actual != null
        && java.security.MessageDigest.isEqual(
            expected.getBytes(java.nio.charset.StandardCharsets.UTF_8),
            actual.getBytes(java.nio.charset.StandardCharsets.UTF_8));
  }

  private static void error(HttpServletResponse res, int status, String code, String message)
      throws IOException {
    res.setStatus(status);
    res.setContentType("application/json;charset=UTF-8");
    res.getWriter()
        .write("{\"code\":\"" + code + "\",\"message\":\"" + message + "\",\"retryable\":false}");
  }
}
