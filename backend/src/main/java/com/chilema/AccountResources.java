package com.chilema;

import org.springframework.stereotype.Component;

/** Called in the same transaction that creates the account, including seed accounts. */
@Component
public class AccountResources {
  private final Db db;

  public AccountResources(Db db) {
    this.db = db;
  }

  public void initialize(long user) {
    db.createCart(user);
    db.createWallet(user);
    db.opening(user);
    db.createAddress(user);
  }
}
