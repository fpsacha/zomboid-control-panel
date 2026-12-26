import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { getUserErrorMessage } from "@/lib/errorMessage";
import { panelBridgeApi, type UnassignedSftpConnection } from "@/lib/api";

/**
 * Shown while the SFTP connection an older version saved for all servers
 * waits to be told whose it is. Nothing uses it until then.
 */
export function UnassignedSftpNotice({
  connection,
  servers,
  onDone,
}: {
  connection: UnassignedSftpConnection;
  servers: Array<{ id: string | number; name: string }>;
  onDone: () => void;
}) {
  const { t } = useTranslation("settings");
  const { toast } = useToast();
  // The server being chosen, or "" while the connection is being deleted.
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (id: string, action: () => Promise<unknown>, done: string) => {
    setBusy(id);
    try {
      await action();
      toast({ title: done, variant: "success" as const });
    } catch (error) {
      toast({
        title: t("bridge.sftpOwnerFailed"),
        description: getUserErrorMessage(error, t("bridge.sftpOwnerFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(null);
      onDone();
    }
  };

  const login = [connection.panelBridgeSftpUsername, connection.panelBridgeSftpHost].filter(Boolean).join("@");
  const folders = [
    connection.panelBridgeSftpBridgePath,
    connection.panelBridgeSftpConfigPath,
    connection.panelBridgeSftpLogPath,
  ].filter(Boolean);

  return (
    <Alert id="sftp-unassigned" className="border-warning/40 bg-warning/10">
      <AlertTitle className="text-warning">{t("bridge.sftpUnassignedTitle")}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>{t(servers.length > 0 ? "bridge.sftpUnassignedDesc" : "bridge.sftpUnassignedAllSet")}</p>
        <div className="font-mono text-xs text-foreground break-all">
          <p>
            {login}:{connection.panelBridgeSftpPort || 22}
          </p>
          {folders.map((folder) => (
            <p key={folder}>{folder}</p>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {servers.map((server) => (
            <Button
              key={server.id}
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() =>
                run(
                  String(server.id),
                  () => panelBridgeApi.assignSftpConnection(server.id),
                  t("bridge.sftpAssigned", { server: server.name }),
                )
              }
            >
              {busy === String(server.id) && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {server.name}
            </Button>
          ))}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null}>
                {t("bridge.sftpUnassignedDelete")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("bridge.sftpUnassignedDeleteTitle")}</AlertDialogTitle>
                <AlertDialogDescription>{t("bridge.sftpUnassignedDeleteDesc")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("updates.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() =>
                    run("", () => panelBridgeApi.deleteUnassignedSftpConnection(), t("bridge.sftpUnassignedDeleted"))
                  }
                >
                  {t("bridge.sftpUnassignedDelete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </AlertDescription>
    </Alert>
  );
}
