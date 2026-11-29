package com.chilema;

import java.time.Duration;
import java.util.List;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

@Component
public class RedisLease {
  private final StringRedisTemplate redis;

  public RedisLease(StringRedisTemplate redis) {
    this.redis = redis;
  }

  public boolean acquire(String key, String token, Duration ttl) {
    return Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(key, token, ttl));
  }

  public boolean release(String key, String token) {
    return Long.valueOf(1)
        .equals(
            redis.execute(
                new DefaultRedisScript<>(
                    "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1])"
                        + " else return 0 end",
                    Long.class),
                List.of(key),
                token));
  }

  public boolean publish(String lockKey, String token, String dataKey, String data, int ttl) {
    return Long.valueOf(1)
        .equals(
            redis.execute(
                new DefaultRedisScript<>(
                    "if redis.call('get',KEYS[1])==ARGV[1] then"
                        + " redis.call('set',KEYS[2],ARGV[2],'EX',ARGV[3]);"
                        + " redis.call('del',KEYS[1]); return 1 else return 0 end",
                    Long.class),
                List.of(lockKey, dataKey),
                token,
                data,
                String.valueOf(ttl)));
  }
}
