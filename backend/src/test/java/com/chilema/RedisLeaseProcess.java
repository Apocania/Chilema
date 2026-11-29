package com.chilema;

import java.time.Duration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

/** Child JVM used by the real Redis integration test; not an application endpoint. */
public class RedisLeaseProcess {
  public static void main(String[] args) throws Exception {
    var factory = new LettuceConnectionFactory(args[0], Integer.parseInt(args[1]));
    factory.afterPropertiesSet();
    factory.start();
    try {
      var redis = new StringRedisTemplate(factory);
      var lease = new RedisLease(redis);
      String readyKey = args[2] + ":ready", attemptedKey = args[2] + ":attempted";
      redis.opsForValue().increment(readyKey);
      redis.expire(readyKey, Duration.ofSeconds(30));
      awaitBoth(redis, readyKey);
      String token = Data.id();
      boolean acquired = lease.acquire(args[2], token, Duration.ofSeconds(15));
      System.out.println(acquired ? "LOCK_ACQUIRED" : "LOCK_BUSY");
      redis.opsForValue().increment(attemptedKey);
      redis.expire(attemptedKey, Duration.ofSeconds(30));
      // The winner holds its lease until the other JVM has actually attempted acquisition.
      // This removes any dependency on JVM startup speed or a fixed sleep duration.
      if (acquired)
        try {
          awaitBoth(redis, attemptedKey);
        } finally {
          if (!lease.release(args[2], token)) throw new IllegalStateException("Lost lock");
        }
    } finally {
      factory.destroy();
    }
  }

  private static void awaitBoth(StringRedisTemplate redis, String key) throws InterruptedException {
    long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
    while (!"2".equals(redis.opsForValue().get(key))) {
      if (System.nanoTime() >= deadline)
        throw new IllegalStateException("Other JVM did not arrive");
      Thread.sleep(20);
    }
  }
}
