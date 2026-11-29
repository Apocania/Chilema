package com.chilema;

import java.util.List;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

@Component
public class RequestLimiter {
  private final StringRedisTemplate redis;

  public RequestLimiter(StringRedisTemplate redis) {
    this.redis = redis;
  }

  public void login(String remoteAddress) {
    try {
      Long count =
          redis.execute(
              new DefaultRedisScript<>(
                  "local n=redis.call('incr',KEYS[1]); if n==1 then"
                      + " redis.call('expire',KEYS[1],60); end; return n",
                  Long.class),
              List.of("chilema:login:" + Data.hash(remoteAddress)));
      if (count != null && count > 15)
        throw new ApiException(429, "RATE_LIMITED", "登录尝试较多，请一分钟后再试");
    } catch (DataAccessException e) {
      throw new ApiException(503, "LOGIN_UNAVAILABLE", "登录服务暂时不可用，请稍后重试");
    }
  }
}
