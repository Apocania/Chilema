package com.chilema;

import static com.chilema.Data.*;

import org.slf4j.*;
import org.springframework.dao.*;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice
public class ApiErrors {
  private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

  @ExceptionHandler(ApiException.class)
  ResponseEntity<?> business(ApiException e) {
    return ResponseEntity.status(e.status)
        .body(
            map(
                "code",
                e.code,
                "message",
                e.getMessage(),
                "retryable",
                e.status >= 500 || e.status == 429,
                "details",
                e.details));
  }

  @ExceptionHandler({
    MethodArgumentNotValidException.class,
    HttpMessageNotReadableException.class,
    IllegalArgumentException.class
  })
  ResponseEntity<?> invalid(Exception e) {
    return ResponseEntity.badRequest()
        .body(map("code", "INVALID_REQUEST", "message", "输入内容无效，请检查后重试", "retryable", false));
  }

  @ExceptionHandler({ConcurrencyFailureException.class, QueryTimeoutException.class})
  ResponseEntity<?> contention(Exception e) {
    return ResponseEntity.status(503)
        .body(map("code", "RETRY_TRANSACTION", "message", "当前操作较多，请使用同一请求键重试", "retryable", true));
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<?> unknown(Exception e, jakarta.servlet.http.HttpServletRequest request) {
    String requestId = java.util.Objects.toString(request.getAttribute("chilema.requestId"), id());
    log.error("request_id={} unexpected API failure", requestId, e);
    return ResponseEntity.status(500)
        .body(
            map(
                "code",
                "INTERNAL_ERROR",
                "message",
                "服务暂时无法完成操作，请查询状态或稍后重试",
                "retryable",
                true,
                "requestId",
                requestId));
  }
}
