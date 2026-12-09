package com.chilema;

import static com.chilema.Data.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import jakarta.servlet.http.Cookie;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(controllers = {MerchantController.class, RiderController.class})
@Import({SecurityConfig.class, ApiErrors.class, MerchantHttpSecurityTest.SecurityEnabled.class})
class MerchantHttpSecurityTest {
  @TestConfiguration
  @EnableWebSecurity
  static class SecurityEnabled {}

  @Autowired MockMvc mvc;
  @MockitoBean Db db;
  @MockitoBean MerchantService merchant;
  @MockitoBean ProductSpecifications specifications;
  @MockitoBean DeliveryService delivery;
  @MockitoBean RequestLimiter limiter;
  @MockitoBean SessionService sessions;

  @Test
  void riderCapabilitiesAreIndependentFromMerchantRolesAndMutationsRequireCsrf() throws Exception {
    String current = "/api/v1/rider/tasks/current";
    mvc.perform(get(current)).andExpect(status().isUnauthorized());
    var cookie = new Cookie("CHILEMA_SESSION", "rider-session");
    when(db.sessionUser(hash("rider-session")))
        .thenReturn(
            map("id", 42, "username", "deliver", "display_name", "配送员", "role", "CONSUMER"));
    mvc.perform(get(current).cookie(cookie)).andExpect(status().isForbidden());

    when(db.isRider(42)).thenReturn(true);
    when(delivery.current(42)).thenReturn(map("task", null));
    mvc.perform(get(current).cookie(cookie)).andExpect(status().isOk());
    mvc.perform(get("/api/v1/merchant/stores").cookie(cookie)).andExpect(status().isForbidden());
    var history = "/api/v1/rider/tasks/history";
    mvc.perform(get(history).cookie(cookie).param("range", "today")).andExpect(status().isOk());
    verify(delivery).page(42, true, null, "today");
    mvc.perform(get(history).cookie(cookie).param("range", "other")).andExpect(status().isOk());
    verify(delivery).page(42, true, null, "all");
    mvc.perform(get("/api/v1/rider/tasks/available").cookie(cookie).param("range", "today"))
        .andExpect(status().isOk());
    verify(delivery).page(42, false, null, "all");
    var availability = "/api/v1/rider/me/availability";
    var body = "{\"acceptingTasks\":true}";
    mvc.perform(
            patch(availability)
                .cookie(cookie)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isForbidden());
    mvc.perform(
            patch(availability)
                .cookie(cookie)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andExpect(status().isOk());
    verify(delivery).availability(42, true);
  }

  @Test
  void merchantEndpointsRejectAnonymousAndConsumers() throws Exception {
    mvc.perform(get("/api/v1/merchant/stores")).andExpect(status().isUnauthorized());

    when(db.sessionUser(hash("buyer-session")))
        .thenReturn(map("id", 7, "username", "demo", "display_name", "小禾", "role", "CONSUMER"));
    mvc.perform(
            get("/api/v1/merchant/stores").cookie(new Cookie("CHILEMA_SESSION", "buyer-session")))
        .andExpect(status().isForbidden());
    mvc.perform(
            get("/api/v1/merchant/stores/1/analytics")
                .cookie(new Cookie("CHILEMA_SESSION", "buyer-session")))
        .andExpect(status().isForbidden());
    verifyNoInteractions(merchant);
  }

  @Test
  void merchantAnalyticsClampsDaysAndRequiresMerchantRole() throws Exception {
    when(db.sessionUser(hash("merchant-session")))
        .thenReturn(
            map("id", 10, "username", "merchant1", "display_name", "店长", "role", "MERCHANT"));
    when(db.merchantStoreIds(10)).thenReturn(List.of(1L));
    when(merchant.analytics(10L, 1L, 30))
        .thenReturn(map("days", 30, "dailyTrend", List.of(), "topProducts", List.of()));
    mvc.perform(
            get("/api/v1/merchant/stores/1/analytics")
                .param("days", "99")
                .cookie(new Cookie("CHILEMA_SESSION", "merchant-session")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.days").value(30));
    verify(merchant).analytics(10L, 1L, 30);
  }

  @Test
  void merchantMutationsRequireCsrfAndReturnSemanticStatusCodes() throws Exception {
    when(db.sessionUser(hash("merchant-session")))
        .thenReturn(
            map("id", 10, "username", "merchant1", "display_name", "店长", "role", "MERCHANT"));
    when(db.merchantStoreIds(10)).thenReturn(List.of(1L));
    var cookie = new Cookie("CHILEMA_SESSION", "merchant-session");

    String createBody =
        """
        {
          "name": "黑椒鸡排饭",
          "description": "嫩煎鸡排配黑椒汁与米饭",
          "category": "招牌饭",
          "tags": "不辣,鸡肉",
          "image": "rice",
          "active": true,
          "skuName": "标准份",
          "price": 2400,
          "onHand": 30
        }
        """;

    mvc.perform(
            post("/api/v1/merchant/stores/1/products")
                .cookie(cookie)
                .contentType(MediaType.APPLICATION_JSON)
                .content(createBody))
        .andExpect(status().isForbidden());
    verifyNoInteractions(merchant);

    when(merchant.createProduct(eq(10L), eq(1L), any()))
        .thenReturn(map("id", 1001L, "name", "黑椒鸡排饭", "storeId", 1L));
    for (String image : List.of("teriyaki_chicken", "/images/food/dish.webp", "https://example.com/food.webp", "javascript:alert(1)")) {
      mvc.perform(post("/api/v1/merchant/stores/1/products").cookie(cookie).with(csrf())
              .contentType(MediaType.APPLICATION_JSON).content(createBody.replace("\"rice\"", "\"" + image + "\"")))
          .andExpect(image.startsWith("javascript:") ? status().isBadRequest() : status().isCreated());
    }
    mvc.perform(
            post("/api/v1/merchant/stores/1/products")
                .cookie(cookie)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(createBody))
        .andExpect(status().isCreated())
        .andExpect(header().string("Location", "/api/v1/merchant/stores/1/products/1001"))
        .andExpect(jsonPath("$.id").value(1001));
  }
}
