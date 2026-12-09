import AssistantWorkspace from "./AssistantWorkspace";
import { useShop } from "@/features/cart/ShopContext";
import { Overlay } from "@/components/ui/Overlay";
export function AssistantDrawer() {
  const s = useShop();
  return (
    <Overlay title="选餐助手" side close={() => s.setSheet(null)}>
      <button
        className="back"
        onClick={() => {
          s.setSheet(null);
          s.navigate("/assistant");
        }}
      >
        打开完整会话 ↗
      </button>
      <AssistantWorkspace />
    </Overlay>
  );
}
