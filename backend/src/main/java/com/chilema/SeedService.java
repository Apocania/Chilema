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

  public SeedService(
      Db db, PasswordEncoder encoder, @Value("${chilema.demo-password}") String password) {
    this.db = db;
    this.encoder = encoder;
    this.password = password;
  }

  @Transactional
  public void initialize() {
    db.lockSeed();
    for (String name : new String[] {"demo", "demo2"}) {
      if (db.userByName(name) != null) continue;
      db.insertUser(name, name.equals("demo") ? "小禾" : "小满", encoder.encode(password));
      long id = n(db.userByName(name), "id");
      db.createCart(id);
      db.createWallet(id);
      db.opening(id);
      db.createAddress(id);
    }
    seedMerchant("merchant1", "一碗好饭店长", 1L);
    seedMerchant("merchant2", "青禾轻食店长", 2L);
  }

  private void seedMerchant(String username, String displayName, long storeId) {
    if (db.store(storeId) == null) return;
    var existing = db.userByName(username);
    long userId;
    if (existing == null) {
      db.insertUserWithRole(username, displayName, encoder.encode(password), "MERCHANT");
      userId = n(db.userByName(username), "id");
      db.createCart(userId);
      db.createWallet(userId);
      db.opening(userId);
      db.createAddress(userId);
    } else {
      userId = n(existing, "id");
    }
    db.bindMerchantStore(userId, storeId);
  }

  @Bean
  ApplicationRunner seedRunner(SeedService service) {
    return args -> service.initialize();
  }
}
