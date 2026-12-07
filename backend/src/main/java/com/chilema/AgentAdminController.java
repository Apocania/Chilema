package com.chilema;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/agent-admin")
public class AgentAdminController {
  private final ModelSettingsService models;

  public AgentAdminController(ModelSettingsService models) {
    this.models = models;
  }

  @GetMapping("/model-settings")
  Object get() {
    return models.view();
  }

  @PutMapping("/model-settings")
  Object save(@RequestBody java.util.Map<String, Object> input) {
    // Provider keys must never be accepted by Java, even as an ignored JSON property.
    if (input.containsKey("apiKey"))
      throw new ApiException(400, "CREDENTIAL_WRONG_DESTINATION", "Key 只能通过管理员面板发送到当前 Agent 内存");
    return models.saveValidated(input);
  }

  @PostMapping("/model-settings/test")
  Object test() {
    return models.test();
  }
}
