"use client";

import { useState } from "react";
import { Modal, Button } from "@/shared/components";
import QwenOAuthModal from "./QwenOAuthModal";

export default function CodebuddyOAuthModal({ popupRef, onSuccess, onClose }) {
  const [region, setRegion] = useState(null);
  if (region) return <QwenOAuthModal isOpen popupRef={popupRef} onSuccess={onSuccess} onClose={onClose}
    providerName="CodeBuddy" endpoint="/api/oauth/codebuddy/subscription-flow" region={region} />;

  const select = value => setRegion(value);
  return (
    <Modal isOpen title="Connect CodeBuddy" onClose={onClose} closeOnOverlay
      footer={<Button size="sm" variant="secondary" onClick={onClose}>Cancel</Button>}>
      <div className="space-y-4 text-sm">
        <p className="text-text-muted">Choose the region of the new account. Copy the authorization URL and open it in a private browser window.</p>
        <div className="grid gap-2">
          <Button variant="secondary" icon="language" onClick={() => select("cn")}>China (codebuddy.cn)</Button>
          <Button variant="secondary" icon="public" onClick={() => select("intl")}>International (codebuddy.ai)</Button>
        </div>
      </div>
    </Modal>
  );
}
