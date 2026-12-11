"use client";

import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import type { TenantApiKeysResponse } from "@lofibill/contract/staff";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { toastManager } from "@/components/ui/toast";

function KeyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toastManager.add({
        title: "Couldn't copy. Select the key and copy it by hand.",
        type: "error",
      });
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <code className="bg-muted min-w-0 flex-1 truncate rounded-md px-2 py-1.5 font-mono text-xs select-all">
          {value}
        </code>
        <Button
          aria-label={`Copy ${label}`}
          onClick={copy}
          size="icon-sm"
          type="button"
          variant="outline"
        >
          {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        </Button>
      </div>
    </div>
  );
}

/** Shown once, right after keys are created or replaced: they can't be read again. */
export function TenantKeysPanel({
  title,
  description = "Copy the API keys for this tenant now.",
  keys,
  onDone,
}: {
  title: string;
  description?: string;
  keys: TenantApiKeysResponse;
  onDone: () => void;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogPanel className="flex flex-col gap-4">
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>
            These keys are shown only once. We store only their hashes, so a lost key can't be
            recovered, only replaced.
          </AlertDescription>
        </Alert>
        {keys.api_key && <KeyRow label="API key" value={keys.api_key} />}
        {keys.sandbox_api_key && <KeyRow label="Sandbox API key" value={keys.sandbox_api_key} />}
      </DialogPanel>
      <DialogFooter>
        <Button onClick={onDone} type="button">
          I've saved the keys
        </Button>
      </DialogFooter>
    </>
  );
}
