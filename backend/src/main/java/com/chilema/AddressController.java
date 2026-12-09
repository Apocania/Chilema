package com.chilema;

import static com.chilema.Data.*;
import jakarta.validation.Valid;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/addresses")
public class AddressController {
  private final Db db;

  public AddressController(Db db) { this.db = db; }

  @GetMapping
  public List<Map<String, Object>> list(@AuthenticationPrincipal SecurityConfig.User user) {
    return db.addresses(user.id()).stream().map(row -> map(
        "id", n(row, "id"), "label", s(row, "label"), "recipient", s(row, "recipient"),
        "detail", s(row, "detail"), "isDefault", bool(row, "is_default"))).toList();
  }

  private Map<String, Object> find(List<Map<String, Object>> rows, long id) {
    return rows.stream().filter(row -> n(row, "id") == id).findFirst()
        .orElseThrow(() -> new ApiException(404, "ADDRESS_NOT_FOUND", "收货地址不存在"));
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  @Transactional
  public Map<String, Object> create(@AuthenticationPrincipal SecurityConfig.User user,
                                   @Valid @RequestBody Requests.CreateAddress r) {
    db.lockUser(user.id());
    int count = db.countActiveAddresses(user.id());
    if (count >= 20) throw new ApiException(400, "ADDRESS_LIMIT", "最多保存 20 个收货地址");
    boolean makeDefault = count == 0 || r.isDefault();
    if (makeDefault) db.clearDefaultAddress(user.id());
    var row = map("user", user.id(), "label", r.label().strip(), "recipient", r.recipient().strip(),
        "detail", r.detail().strip(), "isDefault", makeDefault);
    db.insertAddress(row);
    return find(list(user), n(row, "id"));
  }

  @PatchMapping("/{id}")
  @Transactional
  public Map<String, Object> update(@AuthenticationPrincipal SecurityConfig.User user,
                              @PathVariable long id, @Valid @RequestBody Requests.UpdateAddress r) {
    db.lockUser(user.id());
    var active = list(user);
    var old = find(active, id);
    boolean wasDefault = bool(old, "isDefault");
    boolean makeDefault = active.size() == 1
        || (r.isDefault() == null ? wasDefault : r.isDefault());
    if (makeDefault) db.clearDefaultAddress(user.id());
    db.updateAddress(map("user", user.id(), "id", id, "label", r.label().strip(), "recipient", r.recipient().strip(),
        "detail", r.detail().strip(), "isDefault", makeDefault));
    if (wasDefault && !makeDefault) db.promoteAnotherDefault(user.id(), id);
    return find(list(user), id);
  }

  @DeleteMapping("/{id}")
  @Transactional
  public List<Map<String, Object>> delete(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable long id) {
    db.lockUser(user.id());
    var active = list(user);
    var old = find(active, id);
    if (active.size() == 1) throw new ApiException(400, "LAST_ADDRESS_REQUIRED", "请至少保留一个收货地址");
    db.softDeleteAddress(user.id(), id);
    if (bool(old, "isDefault")) db.promoteFirstAddressDefault(user.id());
    return list(user);
  }
}
