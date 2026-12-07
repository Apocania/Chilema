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

@WebMvcTest(controllers = {MerchantController.class})
@Import({SecurityConfig.class, ApiErrors.class, MerchantHttpSecurityTest.SecurityEnabled.class})
class MerchantHttpSecurityTest {
  @TestConfiguration
  @EnableWebSecurity
  static class SecurityEnabled {}

  @Autowired MockMvc mvc;
  @MockitoBean Db db;
  @MockitoBean MerchantService merchant;
  @MockitoBean ProductSpecifications specifications;

  @Test
  void merchantEndpointsRejectAnonymousAndConsumers() throws Exception {
    mvc.perform(get("/api/v1/merchant/stores")).andExpect(status().isUnauthorized());

    when(db.sessionUser(hash("buyer-session")))
        .thenReturn(map("id", 7, "username", "demo", "display_name", "小禾", "role", "CONSUMER"));
    mvc.perform(
            get("/api/v1/merchant/stores").cookie(new Cookie("CHILEMA_SESSION", "buyer-session")))
        .andExpect(status().isForbidden());
    verifyNoInteractions(merchant);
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
