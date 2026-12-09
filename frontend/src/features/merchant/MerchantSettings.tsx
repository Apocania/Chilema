import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Zap } from "lucide-react";
import { api, timestamp } from "@/lib/api";
import { StoreCard } from "@/features/catalog/StoreCard";
import { Switch } from "@/components/ui/Switch";
import type { MerchantAuditLog, Store } from "@/types";
import { fenToYuanInput, parseYuanToFen } from "./shared";
import type { MerchantTabProps } from "./shared";
import { ImagePicker } from "@/components/common/ImagePicker";
export default function MerchantSettings({
  activeStore,
  user,
  busy,
  mutate,
  setErrorMessage,
}: MerchantTabProps) {
  const activeStoreId = activeStore.id;
  const [pickupPoint, setPickupPoint] = useState("");

  // Store settings form fields
  const [stName, setStName] = useState("");
  const [stCategory, setStCategory] = useState("");
  const [stDesc, setStDesc] = useState("");
  const [stOpen, setStOpen] = useState(true);
  const [stAutoAccept, setStAutoAccept] = useState(false);
  const [stDeliveryYuan, setStDeliveryYuan] = useState("0");
  const [stPackagingYuan, setStPackagingYuan] = useState("0");
  const [stMinSpendYuan, setStMinSpendYuan] = useState("0");
  const [stThresholdYuan, setStThresholdYuan] = useState("0");
  const [stDiscountYuan, setStDiscountYuan] = useState("0");
  const [stEta, setStEta] = useState("25");
  const [stImage, setStImage] = useState(activeStore.image);
  useEffect(() => {
    if (!activeStore) return;
    setStImage(activeStore.image);
    setPickupPoint(activeStore.pickupPoint ?? "");
    setStName(activeStore.name);
    setStCategory(activeStore.category);
    setStDesc(activeStore.description);
    setStOpen(activeStore.open);
    setStAutoAccept(!!activeStore.autoAccept);
    setStDeliveryYuan(fenToYuanInput(activeStore.deliveryFee));
    setStPackagingYuan(fenToYuanInput(activeStore.packagingFee));
    setStMinSpendYuan(fenToYuanInput(activeStore.minSpend));
    setStThresholdYuan(fenToYuanInput(activeStore.discountThreshold));
    setStDiscountYuan(fenToYuanInput(activeStore.discountAmount));
    setStEta(String(activeStore.etaMinutes));
  }, [
    activeStore?.id,
    activeStore?.version,
    activeStore?.open,
    activeStore?.autoAccept,
  ]);

  const auditsQuery = useQuery({
    queryKey: ["merchant-audits", user.id, activeStoreId],
    queryFn: () =>
      api<MerchantAuditLog[]>(`/merchant/stores/${activeStoreId}/audit-logs`),
    enabled: activeStoreId > 0,
  });

  const previewStore: Store = {
    ...activeStore,
    name: stName.trim() || activeStore.name,
    category: stCategory.trim() || activeStore.category,
    description: stDesc.trim() || activeStore.description,
    image: stImage || activeStore.image,
    open: stOpen,
    deliveryFee: parseYuanToFen(stDeliveryYuan) ?? activeStore.deliveryFee,
    packagingFee: parseYuanToFen(stPackagingYuan) ?? activeStore.packagingFee,
    minSpend: parseYuanToFen(stMinSpendYuan) ?? activeStore.minSpend,
    discountThreshold:
      parseYuanToFen(stThresholdYuan) ?? activeStore.discountThreshold,
    discountAmount:
      parseYuanToFen(stDiscountYuan) ?? activeStore.discountAmount,
    etaMinutes: Number(stEta) || activeStore.etaMinutes,
  };

  return (
    <div
      role="tabpanel"
      aria-labelledby="merchant-tab-settings"
      className="merchant-panel-box merchant-settings-layout"
    >
      <div className="merchant-settings-forms">
      <form
        className="merchant-form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          void mutate(async () => {
            await api(`/merchant/stores/${activeStoreId}/delivery-settings`, {
              method: "PATCH",
              body: JSON.stringify({
                expectedVersion: activeStore.version,
                deliveryMode: "RIDER",
                pickupPoint,
              }),
            });
          }, "新订单配送设置已保存");
        }}
      >
        <h3>骑手取餐设置</h3>
        <div className="merchant-pickup-inline">
          <div className="merchant-field">
            <label htmlFor="st-pickup">门店取餐点</label>
            <input
              id="st-pickup"
              value={pickupPoint}
              maxLength={200}
              required
              placeholder="例如：东门一楼 3 号取餐窗"
              onChange={(e) => setPickupPoint(e.target.value)}
            />
          </div>
          <button disabled={busy} className="merchant-btn-primary">
            保存配送设置
          </button>
        </div>
      </form>
      <form
        className="merchant-form-panel"
        aria-labelledby="store-settings-heading"
        onSubmit={(e) => {
          e.preventDefault();
          const deliveryFee = parseYuanToFen(stDeliveryYuan);
          const packagingFee = parseYuanToFen(stPackagingYuan);
          const minSpend = parseYuanToFen(stMinSpendYuan);
          const discountThreshold = parseYuanToFen(stThresholdYuan);
          const discountAmount = parseYuanToFen(stDiscountYuan);
          const etaMinutes = Number(stEta);
          if (
            deliveryFee === null ||
            packagingFee === null ||
            minSpend === null ||
            discountThreshold === null ||
            discountAmount === null
          ) {
            setErrorMessage("费用字段请输入非负数字（最多两位小数）");
            return;
          }
          if (
            !Number.isInteger(etaMinutes) ||
            etaMinutes < 5 ||
            etaMinutes > 180
          ) {
            setErrorMessage("预计送达时间需在 5–180 分钟之间");
            return;
          }
          void mutate(async () => {
            await api(`/merchant/stores/${activeStore.id}`, {
              method: "PATCH",
              body: JSON.stringify({
                name: stName.trim(),
                category: stCategory.trim(),
                description: stDesc.trim(),
                image: stImage,
                open: stOpen,
                autoAccept: stAutoAccept,
                deliveryFee,
                packagingFee,
                minSpend,
                discountThreshold,
                discountAmount,
                etaMinutes,
                fulfillmentMode: "MERCHANT",
              }),
            });
          }, "店铺设置已保存并刷新菜单缓存");
        }}
      >
        <h2 id="store-settings-heading">基础信息与封面图</h2>
        <ImagePicker id="st-image" value={stImage} onChange={setStImage} />
        <div className="merchant-form-grid">
          <div className="merchant-field">
            <label htmlFor="st-name">店铺名称</label>
            <input
              id="st-name"
              value={stName}
              onChange={(e) => setStName(e.target.value)}
              required
              maxLength={100}
            />
          </div>
          <div className="merchant-field">
            <label htmlFor="st-cat">店铺品类</label>
            <input
              id="st-cat"
              value={stCategory}
              onChange={(e) => setStCategory(e.target.value)}
              required
              maxLength={32}
            />
          </div>
          <div className="merchant-field">
            <label htmlFor="st-eta">预计送达（分钟）</label>
            <input
              id="st-eta"
              inputMode="numeric"
              value={stEta}
              onChange={(e) => setStEta(e.target.value)}
              required
            />
          </div>
          <div className="merchant-field">
            <label htmlFor="st-min">起送价（元）</label>
            <input
              id="st-min"
              inputMode="decimal"
              value={stMinSpendYuan}
              onChange={(e) => setStMinSpendYuan(e.target.value)}
              required
            />
          </div>
          <h3 className="merchant-form-subhead">费用与满减策略</h3>
          <div className="merchant-field">
            <label htmlFor="st-delivery">配送费（元/单）</label>
            <input
              id="st-delivery"
              inputMode="decimal"
              value={stDeliveryYuan}
              onChange={(e) => setStDeliveryYuan(e.target.value)}
              required
            />
          </div>
          <div className="merchant-field">
            <label htmlFor="st-pkg">包装费（元/件）</label>
            <input
              id="st-pkg"
              inputMode="decimal"
              value={stPackagingYuan}
              onChange={(e) => setStPackagingYuan(e.target.value)}
              required
            />
          </div>
          <div className="merchant-field">
            <label htmlFor="st-th">满减门槛（元）</label>
            <input
              id="st-th"
              inputMode="decimal"
              value={stThresholdYuan}
              onChange={(e) => setStThresholdYuan(e.target.value)}
              required
            />
          </div>
          <div className="merchant-field">
            <label htmlFor="st-disc">满减立减（元）</label>
            <input
              id="st-disc"
              inputMode="decimal"
              value={stDiscountYuan}
              onChange={(e) => setStDiscountYuan(e.target.value)}
              required
            />
          </div>
          <div className="merchant-field">
            <label>营业状态</label>
            <div className="merchant-radio-row">
              <label className="merchant-radio-label">
                <input
                  type="radio"
                  name="store-open"
                  checked={stOpen}
                  onChange={() => setStOpen(true)}
                />
                营业中
              </label>
              <label className="merchant-radio-label">
                <input
                  type="radio"
                  name="store-open"
                  checked={!stOpen}
                  onChange={() => setStOpen(false)}
                />
                休息中
              </label>
            </div>
          </div>
          <div className="merchant-field full">
            <label className="merchant-switch-card">
              <div className="merchant-switch-copy">
                <strong>
                  <Zap size={14} />
                  自动接单
                </strong>
                <span>
                  开启后，顾客完成付款将自动接单并直接进入备餐环节；后厨制作、出餐与骑手配送流程保持不变。
                </span>
              </div>
              <Switch
                checked={stAutoAccept}
                aria-label="开启自动接单"
                disabled={busy}
                onCheckedChange={setStAutoAccept}
              />
            </label>
          </div>
          <div className="merchant-field full">
            <label htmlFor="st-desc">店铺简介</label>
            <textarea
              id="st-desc"
              value={stDesc}
              onChange={(e) => setStDesc(e.target.value)}
              required
              maxLength={240}
            />
          </div>
        </div>
        <div className="merchant-form-actions">
          <button
            type="submit"
            className="merchant-btn-primary"
            disabled={busy}
          >
            保存店铺设置
          </button>
        </div>
      </form>
      </div>

      <aside className="merchant-live-preview" aria-label="顾客端实时预览">
        <div className="merchant-preview-head">
          <span>
            <Eye size={15} />
            顾客端实时预览
          </span>
          <small>修改左侧内容，右侧所见即所得</small>
        </div>
        <div className="merchant-preview-stage" aria-hidden="true">
          <StoreCard store={previewStore} />
        </div>
        <p className="merchant-preview-tip">
          取餐点：{pickupPoint || "门店取餐柜台"} ·{" "}
          {stAutoAccept ? "已开启自动接单" : "人工确认接单"} ·
          保存后立即同步给食客端与骑手端。
        </p>
      </aside>

      <section
        className="merchant-form-panel merchant-settings-audit"
        aria-label="维护审计记录"
      >
        <h3>最近维护审计记录</h3>
        {auditsQuery.isPending ? (
          <p className="hint">正在读取审计记录…</p>
        ) : (auditsQuery.data ?? []).length === 0 ? (
          <p className="hint">
            暂无维护记录，修改菜单、库存或处理订单后将自动留痕。
          </p>
        ) : (
          <div
            className="merchant-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="商家维护审计日志"
          >
            <table className="merchant-table">
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">操作账号</th>
                  <th scope="col">动作</th>
                  <th scope="col">变更摘要</th>
                </tr>
              </thead>
              <tbody>
                {(auditsQuery.data ?? []).map((log) => (
                  <tr key={log.id}>
                    <td className="merchant-num">{timestamp(log.createdAt)}</td>
                    <td>
                      {log.displayName} ({log.username})
                    </td>
                    <td>
                      <span className="merchant-order-id">{log.action}</span>
                    </td>
                    <td>{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
