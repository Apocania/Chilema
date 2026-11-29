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
  }

  @Bean
  ApplicationRunner seedRunner(SeedService service) {
    return args -> service.initialize();
  }
}
