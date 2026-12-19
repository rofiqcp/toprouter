import { useState } from "react";
import TokenLimitsModal from "@/shared/components/TokenLimitsModal";
import PropTypes from "prop-types";
import { CapacityBadges } from "@/shared/components";
import { formatLatencySeconds } from "@/shared/utils/modelTestResult";

export default function ModelRow({
  model,
  fullModel,
  copied,
  onCopy,
  testResult,
  isCustom,
  isFree,
  onDeleteAlias,
  onTest,
  isTesting,
  onDisable,
  caps,
  thinkingSuffix,
  tokenLimits,
  onSaveTokenLimits,
}) {
  const [showLimits, setShowLimits] = useState(false);
  const displayModel = thinkingSuffix ? `${fullModel}(${thinkingSuffix})` : fullModel;
  const ok = testResult?.ok === true;
  const failed = !!testResult && !ok;
  const borderColor = ok ? "border-green-500/40" : failed ? "border-red-500/40" : "border-border";
  const iconColor = ok ? "#22c55e" : failed ? "#ef4444" : undefined;

  return (
    <div className={`group w-full min-w-0 rounded-lg border p-3 ${borderColor} hover:bg-sidebar/50`}>
      <div className="flex min-w-0 items-start gap-3">
        <span
          className="material-symbols-outlined mt-0.5 shrink-0 text-base text-text-muted"
          style={iconColor ? { color: iconColor } : undefined}
        >
          {isTesting ? "progress_activity" : ok ? "check_circle" : failed ? "cancel" : "smart_toy"}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <p className="min-w-0 truncate text-sm font-medium text-text-main">{model.id}</p>
            {isFree && (
              <span className="rounded bg-green-500/10 px-1.5 py-0.5 text-[10px] font-medium text-green-600 dark:text-green-400">
                FREE
              </span>
            )}
            {model.catalogStatus === "LISTED" && !ok && (
              <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-400"
                    title="Listed by OpenCode, but inference not verified">
                LISTED · UNVERIFIED
              </span>
            )}
          </div>

          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
            <code className="max-w-full break-all rounded bg-sidebar px-1.5 py-0.5 font-mono text-xs text-text-muted">
              {displayModel}
            </code>
            {model.name && model.name !== model.id && (
              <span className="truncate text-[10px] italic text-text-muted/70">{model.name}</span>
            )}
            <CapacityBadges caps={caps} colorOverride="text-text-muted/70" size={12} />
            {onSaveTokenLimits && <span className="text-[10px] text-text-muted">{tokenLimits ? "Manual" : "Auto"}</span>}
          </div>

          {(testResult || isTesting) && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              {isTesting ? (
                <span className="text-primary">Testing…</span>
              ) : (
                <>
                  <span className={ok ? "font-medium text-green-600 dark:text-green-400" : "font-medium text-red-600 dark:text-red-400"}>
                    {ok ? "CALLABLE" : testResult.classification === "POLICY_BLOCKED" ? "BLOCKED" : testResult.classification === "RATE_LIMITED" || testResult.status === 429
                      ? "RATE LIMITED" : testResult.classification === "DEPRECATED" || testResult.status === 410
                      ? "DEPRECATED" : testResult.classification === "UNAVAILABLE"
                      ? "UNAVAILABLE" : "FAILED"}
                  </span>
                  <span className={testResult.accessed ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                    Accessed {testResult.accessed ? "✓" : "✕"}
                  </span>
                  <span className={testResult.replied ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                    Reply {testResult.replied ? "✓" : "✕"}
                  </span>
                  <span className="font-mono text-text-muted">{formatLatencySeconds(testResult.latencyMs)}</span>
                  {testResult.status && <span className="text-text-muted">HTTP {testResult.status}</span>}
                  {testResult.note && <span className="text-text-muted">{testResult.note}</span>}
                </>
              )}
            </div>
          )}

          {testResult?.error && (
            <p className="mt-1 break-words text-[10px] text-red-500" title={testResult.error}>
              {testResult.error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onSaveTokenLimits && <button type="button" onClick={() => setShowLimits(true)} title="Edit token limits" aria-label="Edit token limits"
            className="rounded p-1 text-text-muted hover:bg-sidebar hover:text-primary">
            <span className="material-symbols-outlined text-base">tune</span>
          </button>}
          {onTest && (
            <button
              type="button"
              aria-label={`Test ${displayModel}`}
              onClick={onTest}
              disabled={isTesting}
              className="rounded p-1 text-text-muted transition-colors hover:bg-sidebar hover:text-primary disabled:opacity-50"
              title={isTesting ? "Testing…" : "Test model"}
            >
              <span
                className="material-symbols-outlined text-base"
                style={isTesting ? { animation: "spin 1s linear infinite" } : undefined}
              >
                {isTesting ? "progress_activity" : "science"}
              </span>
            </button>
          )}
          <button
            type="button"
            aria-label={`Copy ${displayModel}`}
            onClick={() => onCopy(displayModel, `model-${model.id}`)}
            className="rounded p-1 text-text-muted hover:bg-sidebar hover:text-primary"
            title={copied === `model-${model.id}` ? "Copied!" : "Copy model id"}
          >
            <span className="material-symbols-outlined text-base">
              {copied === `model-${model.id}` ? "check" : "content_copy"}
            </span>
          </button>
          {isCustom ? (
            <button
              type="button"
              aria-label={`Remove ${displayModel}`}
              onClick={onDeleteAlias}
              className="rounded p-1 text-text-muted hover:bg-red-500/10 hover:text-red-500"
              title="Remove custom model"
            >
              <span className="material-symbols-outlined text-base">delete</span>
            </button>
          ) : onDisable ? (
            <button
              type="button"
              aria-label={`Disable ${displayModel}`}
              onClick={onDisable}
              className="rounded p-1 text-text-muted hover:bg-red-500/10 hover:text-red-500"
              title="Disable this model"
            >
              <span className="material-symbols-outlined text-base">delete</span>
            </button>
          ) : null}
        </div>
      </div>
      {showLimits && <TokenLimitsModal title={`Token limits — ${model.id}`} initial={tokenLimits} effective={caps}
        onSave={onSaveTokenLimits} onClose={() => setShowLimits(false)} />}
    </div>
  );
}

ModelRow.propTypes = {
  model: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string,
  }).isRequired,
  fullModel: PropTypes.string.isRequired,
  alias: PropTypes.string,
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  testResult: PropTypes.shape({
    ok: PropTypes.bool,
    latencyMs: PropTypes.number,
    status: PropTypes.number,
    accessed: PropTypes.bool,
    replied: PropTypes.bool,
    error: PropTypes.string,
    note: PropTypes.string,
  }),
  isCustom: PropTypes.bool,
  isFree: PropTypes.bool,
  onDeleteAlias: PropTypes.func,
  onTest: PropTypes.func,
  isTesting: PropTypes.bool,
  onDisable: PropTypes.func,
  caps: PropTypes.object,
  thinkingSuffix: PropTypes.string,
  tokenLimits: PropTypes.object,
  onSaveTokenLimits: PropTypes.func,
};
