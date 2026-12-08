package com.chilema;

import static com.chilema.Data.*;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SeedService {
  private final Db db;
  private final PasswordEncoder encoder;
  private final String password;
  private final AccountResources resources;

  public SeedService(
      Db db,
      PasswordEncoder encoder,
      @Value("${chilema.demo-password}") String password,
      AccountResources resources) {
    this.db = db;
    this.encoder = encoder;
    this.password = password;
    this.resources = resources;
  }

  @Transactional
  public void initialize() {
    db.lockSeed();
    for (String name : new String[] {"demo", "demo2"}) {
      if (db.userByName(name) != null) continue;
      db.insertUser(name, name.equals("demo") ? "小禾" : "小满", encoder.encode(password));
      long id = n(db.userByName(name), "id");
      resources.initialize(id);
    }
    seedMerchant("merchant1", "一碗好饭店长", 1L, 3L);
    seedMerchant("merchant2", "青禾轻食店长", 2L, 4L);
  }

  private void seedMerchant(String username, String displayName, long storeId, long additionalStoreId) {
    if (db.store(storeId) == null) return;
    var existing = db.userByName(username);
    long userId;
    if (existing == null) {
      db.insertUserWithRole(username, displayName, encoder.encode(password), "MERCHANT");
      userId = n(db.userByName(username), "id");
      resources.initialize(userId);
    } else {
      userId = n(existing, "id");
    }
    db.bindMerchantStore(userId, storeId);
    if (db.store(additionalStoreId) != null && !db.hasStoreMerchant(additionalStoreId))
      db.bindMerchantStore(userId, additionalStoreId);
  }

  @Bean
  ApplicationRunner seedRunner(SeedService service) {
    return args -> service.initialize();
  }
}
