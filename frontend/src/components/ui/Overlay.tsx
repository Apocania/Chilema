import { useSyncExternalStore, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Alert from "@radix-ui/react-alert-dialog";
import { Drawer } from "vaul";
import { X } from "lucide-react";
const media = window.matchMedia("(max-width:767px)");
function subscribe(callback: () => void) {
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
export function Overlay({
  title,
  children,
  close,
  side = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  side?: boolean;
}) {
  const mobile = useSyncExternalStore(subscribe, () => media.matches);
  const closeButton = (
    <button aria-label="关闭" onClick={close} className="icon-button">
      <X size={20} />
    </button>
  );
  if (mobile)
    return (
      <Drawer.Root
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="scrim" />
          <Drawer.Content
            className="sheet mobile-sheet"
            aria-describedby={undefined}
          >
            <div className="handle" />
            <header>
              <Drawer.Title>{title}</Drawer.Title>
              {closeButton}
            </header>
            <div className="sheet-body">{children}</div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    );
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content
          className={"sheet " + (side ? "side-sheet" : "center-sheet")}
          aria-describedby={undefined}
        >
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            {closeButton}
          </header>
          <div className="sheet-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Confirmation({
  title,
  message,
  accept = "确认",
  close,
  confirm,
}: {
  title: string;
  message: string;
  accept?: string;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Alert.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Alert.Portal>
        <Alert.Overlay className="scrim" />
        <Alert.Content className="confirm-box">
          <Alert.Title>{title}</Alert.Title>
          <Alert.Description>{message}</Alert.Description>
          <footer>
            <Alert.Cancel className="secondary">取消</Alert.Cancel>
            <Alert.Action className="primary" onClick={confirm}>
              {accept}
            </Alert.Action>
          </footer>
        </Alert.Content>
      </Alert.Portal>
    </Alert.Root>
  );
}
