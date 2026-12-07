package com.chilema;

import static com.chilema.Data.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Real Spring MVC + Security filters; dependencies are mocked so these checks need no containers.
 */
@WebMvcTest(
    controllers = {
      AgentAdminController.class,
      AgentConversationController.class,
      ProfileController.class,
      PreferenceProposalController.class
    },
    properties = {
      "chilema.agent.admin-token=test-admin-token",
      "chilema.agent.worker-token=test-worker-token"
    })
@Import({SecurityConfig.class, AgentHttpSecurityTest.SecurityEnabled.class})
class AgentHttpSecurityTest {
  @TestConfiguration
  @EnableWebSecurity
  static class SecurityEnabled {}

  @Autowired MockMvc mvc;
  @MockitoBean Db db;
  @MockitoBean ModelSettingsService models;
  @MockitoBean AgentRunService runs;
  @MockitoBean AgentStore store;
  @MockitoBean AgentCardService cards;
  @MockitoBean AgentEventStreams streams;
  @MockitoBean AgentCheckoutService checkout;
  @MockitoBean ProfileService profiles;
  @MockitoBean RecommendationService recommendations;
  @MockitoBean MemoryService memories;
  @MockitoBean PreferenceProposalService proposals;

  @Test
  void onlyTheBrowserOwnerCanConfirmALongTermPreferenceWithCsrf() throws Exception {
    String path = "/api/v1/me/preference-proposals/proposal-1/confirm";
    mvc.perform(
            post(path)
                .header("X-Agent-Worker", "test-worker-token")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"revision\":0}"))
        .andExpect(status().isUnauthorized());
    when(db.sessionUser(hash("profile-session")))
        .thenReturn(map("id", 7, "username", "buyer", "display_name", "用户"));
    var session = new Cookie("CHILEMA_SESSION", "profile-session");
    mvc.perform(
            post(path)
                .cookie(session)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"revision\":0}"))
        .andExpect(status().isForbidden());
    when(proposals.confirm(7, "proposal-1", 0, "confirm-key-1"))
        .thenReturn(map("status", "CONFIRMED"));
    mvc.perform(
            post(path)
                .cookie(session)
                .with(csrf())
                .header("Idempotency-Key", "confirm-key-1")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"revision\":0,\"userId\":999}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("CONFIRMED"));
    verify(proposals, times(1)).confirm(7, "proposal-1", 0, "confirm-key-1");
  }

  @Test
  void internalSettingsRequireTheirOwnServiceIdentity() throws Exception {
    when(models.view()).thenReturn(map("hasKey", true, "revision", 1));
    mvc.perform(get("/internal/agent-admin/model-settings")).andExpect(status().isUnauthorized());
    mvc.perform(
            get("/internal/agent-admin/model-settings")
                .header("X-Agent-Worker", "test-worker-token"))
        .andExpect(status().isUnauthorized());
    mvc.perform(
            get("/internal/agent-admin/model-settings").header("X-Agent-Admin", "test-admin-token"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.hasKey").value(true))
        .andExpect(jsonPath("$.apiKey").doesNotExist());
    verify(models, times(1)).view();
  }

  @Test
  void checkoutNeedsBrowserSessionAndCsrfAndUsesSessionOwner() throws Exception {
    String path = "/api/v1/agent/cards/card-1/checkout";
    mvc.perform(
            post(path)
                .header("X-Agent-Worker", "test-worker-token")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"cardRevision\":1}"))
        .andExpect(status().isUnauthorized());
    when(db.sessionUser(hash("user-session")))
        .thenReturn(map("id", 7, "username", "buyer", "display_name", "用户"));
    var session = new Cookie("CHILEMA_SESSION", "user-session");
    mvc.perform(
            post(path)
                .cookie(session)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"cardRevision\":1}"))
        .andExpect(status().isForbidden());
    verifyNoInteractions(checkout);
    when(checkout.checkout(7, "card-1", 1, "request-key-1"))
        .thenReturn(map("id", "order-1", "paymentState", "PAID"));
    mvc.perform(
            post(path)
                .cookie(session)
                .with(csrf())
                .header("Idempotency-Key", "request-key-1")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"cardRevision\":1,\"userId\":999}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.paymentState").value("PAID"));
    verify(checkout).checkout(7, "card-1", 1, "request-key-1");
  }

  @Test
  void invalidSettingsNeverReflectSubmittedCredentials() throws Exception {
    mvc.perform(
            put("/internal/agent-admin/model-settings")
                .header("X-Agent-Admin", "test-admin-token")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"apiKey\":\"private-test-key\",\"maxTurns\":0}"))
        .andExpect(status().isBadRequest())
        .andExpect(
            content()
                .string(
                    org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("private-test-key"))));
    verifyNoInteractions(models);
  }

  @Test
  void authenticatedSseKeepsReplayCursorThroughAsyncDispatch() throws Exception {
    when(db.sessionUser(hash("sse-session")))
        .thenReturn(map("id", 7, "username", "buyer", "display_name", "用户"));
    var emitter = new org.springframework.web.servlet.mvc.method.annotation.SseEmitter();
    when(streams.open(7, "conversation-1", 42)).thenReturn(emitter);
    var result =
        mvc.perform(
                get("/api/v1/agent/conversations/conversation-1/stream")
                    .cookie(new Cookie("CHILEMA_SESSION", "sse-session"))
                    .header("Last-Event-ID", "42"))
            .andExpect(request().asyncStarted())
            .andReturn();
    emitter.send(
        org.springframework.web.servlet.mvc.method.annotation.SseEmitter.event()
            .id("43")
            .name("agent")
            .data(map("seq", 43, "type", "message", "data", map("text", "已恢复"))));
    emitter.complete();
    mvc.perform(asyncDispatch(result))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_EVENT_STREAM))
        .andExpect(content().string(org.hamcrest.Matchers.containsString("id:43")))
        .andExpect(content().string(org.hamcrest.Matchers.containsString("event:agent")));
    verify(streams).open(7, "conversation-1", 42);
  }
}
