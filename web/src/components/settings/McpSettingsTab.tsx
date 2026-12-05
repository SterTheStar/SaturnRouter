import { useEffect, useState } from "react";
import { mcpSettings } from "../../api/client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export default function McpSettingsTab() {
  const [enabled, setEnabled] = useState<boolean>();
  const [key, setKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const endpoint = new URL("/api/mcp", window.location.origin).href;

  useEffect(() => {
    let active = true;
    mcpSettings.status().then(
      (status) => { if (active) setEnabled(status.enabled); },
      () => { if (active) setError("Could not load MCP settings. Reload the page to retry."); },
    );
    return () => { active = false; };
  }, []);

  async function update(action: "rotate" | "revoke") {
    if (enabled && !window.confirm(action === "rotate"
      ? "Replace the current MCP key? Existing clients will need the new key."
      : "Revoke the MCP key and disable access?")) return;
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      if (action === "rotate") {
        const status = await mcpSettings.rotate();
        setEnabled(status.enabled);
        setKey(status.key);
      } else {
        setEnabled((await mcpSettings.revoke()).enabled);
        setKey(undefined);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update MCP settings.");
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
    } catch {
      setError("Clipboard unavailable. Select and copy the key manually.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          Model Context Protocol
          {enabled !== undefined && <Badge variant={enabled ? "default" : "secondary"}>{enabled ? "Enabled" : "Disabled"}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Connect trusted agents to manage providers, credentials, models and routing. This key grants administrative access to the MCP tools.
        </p>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="space-y-2">
          <label htmlFor="mcp-endpoint" className="text-sm font-medium">Streamable HTTP endpoint</label>
          <Input id="mcp-endpoint" readOnly value={endpoint} onFocus={(event) => event.target.select()} />
          <p className="text-sm text-muted-foreground">Set the header <code>Authorization: Bearer &lt;MCP key&gt;</code> in your client.</p>
        </div>
        {key && (
          <div className="space-y-2">
            <label htmlFor="mcp-key" className="text-sm font-medium">MCP key (shown only once)</label>
            <div className="flex gap-2">
              <Input id="mcp-key" readOnly value={key} autoComplete="off" onFocus={(event) => event.target.select()} />
              <Button variant="outline" onClick={copyKey}>{copied ? "Copied" : "Copy key"}</Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || enabled === undefined} onClick={() => update("rotate")}>
            {enabled ? "Rotate key" : "Generate key and enable"}
          </Button>
          {enabled && <Button variant="destructive" disabled={busy} onClick={() => update("revoke")}>Revoke and disable</Button>}
        </div>
      </CardContent>
    </Card>
  );
}
