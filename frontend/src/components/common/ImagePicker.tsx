import { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { FoodImage } from "./FoodImage";
import { presets, safeImageUrl } from "@/lib/food-images";
export function ImagePicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (s: string) => void;
}) {
  const [mode, setMode] = useState(
    value.startsWith("https:") || value.startsWith("/images/")
      ? "url"
      : "preset",
  );
  return (
    <div className="image-picker">
      <Tabs.Root value={mode} onValueChange={setMode}>
        <Tabs.List aria-label="图片来源" className="chip-row">
          <Tabs.Trigger value="preset" type="button">
            精选美食图库
          </Tabs.Trigger>
          <Tabs.Trigger value="url" type="button">
            自定义图片
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="preset">
          <div className="image-options">
            {presets.map((p) => (
              <button
                type="button"
                key={p.key}
                aria-pressed={p.key === value}
                onClick={() => onChange(p.key)}
              >
                <FoodImage image={p.key} />
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        </Tabs.Content>
        <Tabs.Content value="url">
          <label htmlFor={id}>图片 URL</label>
          <input
            id={id}
            maxLength={240}
            placeholder="https:// 或 /images/food/"
            value={value}
            onChange={(e) => {
              const url = e.target.value.trim();
              onChange(url);
              e.target.setCustomValidity(
                safeImageUrl(url)
                  ? ""
                  : "请输入有效的 HTTPS 图片 URL 或站内图片路径",
              );
            }}
          />
          {safeImageUrl(value) ? (
            <FoodImage
              className="image-preview"
              image={value}
              name="自定义图片预览"
            />
          ) : (
            <small>请输入 HTTPS 链接或 /images/ 下的图片路径</small>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
