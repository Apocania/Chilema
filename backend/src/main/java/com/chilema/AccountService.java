package com.chilema;

import static com.chilema.Data.*;

import java.util.Map;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountService {
  private final Db db;
  private final PasswordEncoder encoder;
  private final AccountResources resources;
  private final MerchantOnboardingService merchants;

  public AccountService(
      Db db,
      PasswordEncoder encoder,
      AccountResources resources,
      MerchantOnboardingService merchants) {
    this.db = db;
    this.encoder = encoder;
    this.resources = resources;
    this.merchants = merchants;
  }

  public String encode(String password) {
    return encoder.encode(password);
  }

  @Transactional
  public long register(AuthRequests.Registration input, String encodedPassword) {
    return register(input, encodedPassword, false);
  }

  @Transactional
  public long register(AuthRequests.Registration input, String encodedPassword, boolean rider) {
    Map<String, Object> values =
        map(
            "username",
            input.username(),
            "displayName",
            input.displayName(),
            "password",
            encodedPassword,
            "role",
            input.store() == null ? "CONSUMER" : "MERCHANT");
    db.insertAccount(values);
    long user = n(values, "id");
    resources.initialize(user);
    if (input.store() != null) merchants.createStore(user, input.store());
    if (rider) db.insertRiderProfile(user);
    return user;
  }

  public boolean usernameExists(String name) {
    return db.userByName(name) != null;
  }
}
