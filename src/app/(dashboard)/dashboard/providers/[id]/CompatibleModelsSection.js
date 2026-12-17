"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Button } from "@/shared/components";
import { getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";
import {
  loadModelTestState,
  normalizeModelTestResult,
  saveModelTestState,
  sortModelIdsByTestResult,
} from "@/shared/utils/modelTestResult";
import ModelRow from "./ModelRow";

export default function CompatibleModelsSection({
  providerStorageAlias,
  providerDisplayAlias,
  modelAliases,
  customModels,
  copied,
  onCopy,
  onDeleteAlias,
  onAddCustomModel,
  onSaveTokenLimits,
  getStoredTokenLimits,
  getCaps,
  onImportModels,
  onDeleteCustomModel,
  onDeleteAllModels,
  connections,
  isAnthropic,
}) {
  const [newModel, setNewModel] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [testingModelId, setTestingModelId] = useState(null);
  const [testingAllModels, setTestingAllModels] = useState(false);
  const [testingProgress, setTestingProgress] = useState({ current: 0, total: 0 });
  const [modelTestResults, setModelTestResults] = useState({});
  const [sortedModelIds, setSortedModelIds] = useState([]);
  const [modelTestHydratedProvider, setModelTestHydratedProvider] = useState(null);
  const [batchTestSummary, setBatchTestSummary] = useState(null);

  useEffect(() => {
    let cancelled = false;
    loadModelTestState(providerStorageAlias).then((persisted) => {
      if (cancelled) return;
      setSortedModelIds(persisted.order);
      setModelTestResults(persisted.results);
      if (persisted.summary?.type === "test" || persisted.summary?.type === "test-progress") {
        setBatchTestSummary(persisted.summary);
      }
      setTestingModelId(null);
      setTestingAllModels(false);
      setTestingProgress({ current: 0, total: 0 });
      setModelTestHydratedProvider(providerStorageAlias);
    });
    return () => {
      cancelled = true;
    };
  }, [providerStorageAlias]);

  useEffect(() => {
    const handleReset = (event) => {
      if (event?.detail?.providerAlias !== providerStorageAlias) return;
      setSortedModelIds([]);
      setModelTestResults({});
    };
    window.addEventListener("modelTestStateCleared", handleReset);
    return () => window.removeEventListener("modelTestStateCleared", handleReset);
  }, [providerStorageAlias]);

  const allModels = getProviderCustomModelRows({
    customModels,
    modelAliases,
    providerAlias: providerStorageAlias,
    type: "llm",
  });

  const modelById = new Map(allModels.map((model) => [model.id, model]));
  const displayedModels = sortedModelIds.length > 0
    ? [
        ...sortedModelIds.map((id) => modelById.get(id)).filter(Boolean),
        ...allModels.filter((model) => !sortedModelIds.includes(model.id)),
      ]
    : allModels;

  const testOneModel = async (modelId) => {
    const startedAt = performance.now();
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerStorageAlias}/${modelId}` }),
      });
      const data = await res.json().catch(() => ({}));
      return normalizeModelTestResult(data, Math.round(performance.now() - startedAt));
    } catch (error) {
      return normalizeModelTestResult(
        { ok: false, error: error.message || "Network error", accessed: false, replied: false },
        Math.round(performance.now() - startedAt),
      );
    }
  };

  const handleTestModel = async (modelId) => {
    if (
      modelTestHydratedProvider !== providerStorageAlias ||
      testingModelId ||
      testingAllModels
    ) return;
    setTestingModelId(modelId);
    setBatchTestSummary(null);
    try {
      const result = await testOneModel(modelId);
      const nextResults = { ...modelTestResults, [modelId]: result };
      setModelTestResults(nextResults);
      const saved = await saveModelTestState(
        providerStorageAlias,
        sortedModelIds,
        nextResults,
        batchTestSummary?.type === "test" ? batchTestSummary : null,
      );
      if (!saved) alert("Test result could not be saved to database.");
    } finally {
      setTestingModelId(null);
    }
  };

  const handleTestAllModels = async () => {
    if (
      modelTestHydratedProvider !== providerStorageAlias ||
      testingAllModels ||
      testingModelId ||
      displayedModels.length === 0
    ) return;
    const activeConnection =
      connections.find((conn) => conn.isActive !== false) || connections[0];
    if (!activeConnection?.id) return;

    const testSequence = [...displayedModels];
    const results = { ...modelTestResults };
    const ids = testSequence.map((model) => model.id);
    let passed = 0;

    setTestingAllModels(true);
    setBatchTestSummary(null);
    setTestingProgress({ current: 0, total: testSequence.length });

    try {
      for (let index = 0; index < testSequence.length; index += 1) {
        const model = testSequence[index];
        setTestingModelId(model.id);
        setTestingProgress({ current: index + 1, total: testSequence.length });

        const result = await testOneModel(model.id);
        results[model.id] = result;
        if (result.ok) passed += 1;
        setModelTestResults({ ...results });

        const completed = index + 1;
        const checkpointSummary = {
          type: "test-progress",
          total: testSequence.length,
          completed,
          passed,
          failed: completed - passed,
          testedAt: new Date().toISOString(),
        };
        await saveModelTestState(
          providerStorageAlias,
          ids,
          results,
          checkpointSummary,
        );
      }

      const sortedOrder = sortModelIdsByTestResult(ids, results);
      setSortedModelIds(sortedOrder);
      const finalSummary = {
        type: "test",
        total: testSequence.length,
        completed: testSequence.length,
        passed,
        failed: testSequence.length - passed,
        testedAt: new Date().toISOString(),
      };
      const saved = await saveModelTestState(
        providerStorageAlias,
        sortedOrder,
        results,
        finalSummary,
      );
      setBatchTestSummary({ ...finalSummary, storageError: !saved });
    } finally {
      setTestingModelId(null);
      setTestingAllModels(false);
      setTestingProgress({ current: 0, total: 0 });
    }
  };

  const handleAdd = async () => {
    if (!newModel.trim() || adding) return;
    const modelId = newModel.trim();
    if (allModels.some((model) => model.id === modelId)) {
      alert("Model already exists for this provider.");
      return;
    }

    setAdding(true);
    try {
      await onAddCustomModel(modelId);
      setNewModel("");
    } catch (error) {
      console.log("Error adding model:", error);
    } finally {
      setAdding(false);
    }
  };

  const handleImport = async () => {
    if (importing) return;
    const activeConnection = connections.find((conn) => conn.isActive !== false);
    if (!activeConnection) return;

    setImporting(true);
    setBatchTestSummary(null);
    try {
      const res = await fetch(`/api/providers/${activeConnection.id}/models`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Failed to import models");
        return;
      }
      const models = data.models || [];
      if (models.length === 0) {
        alert("No models returned from /models.");
        return;
      }
      const result = await onImportModels(models);
      setBatchTestSummary({
        imported: result?.added || 0,
        returned: models.length,
        warning: data.warning || "",
      });
    } catch (error) {
      console.log("Error importing models:", error);
      alert(error.message || "Failed to import models");
    } finally {
      setImporting(false);
    }
  };

  const canImport = connections.some((conn) => conn.isActive !== false);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">
        Add {isAnthropic ? "Anthropic" : "OpenAI"}-compatible models manually or import them from the /models endpoint.
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[240px] flex-1">
          <label htmlFor="new-compatible-model-input" className="mb-1 block text-xs text-text-muted">
            Model ID
          </label>
          <input
            id="new-compatible-model-input"
            type="text"
            value={newModel}
            onChange={(e) => setNewModel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            placeholder={isAnthropic ? "claude-3-opus-20240229" : "gpt-4o"}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
          />
        </div>
        <Button size="sm" icon="add" onClick={handleAdd} disabled={!newModel.trim() || adding}>
          {adding ? "Adding..." : "Add"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon="download"
          onClick={handleImport}
          disabled={!canImport || importing || testingAllModels}
        >
          {importing ? "Importing..." : "Import All"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon="science"
          onClick={handleTestAllModels}
          disabled={
            modelTestHydratedProvider !== providerStorageAlias ||
            !canImport ||
            allModels.length === 0 ||
            testingAllModels ||
            !!testingModelId
          }
        >
          {testingAllModels
            ? `Testing ${testingProgress.current}/${testingProgress.total}`
            : `Test All (${allModels.length})`}
        </Button>
        <Button
          size="sm"
          variant="danger"
          icon="delete"
          onClick={onDeleteAllModels}
          disabled={allModels.length === 0 || importing || testingAllModels}
        >
          Delete All
        </Button>
      </div>

      {!canImport && (
        <p className="text-xs text-text-muted">
          Add an active connection to enable importing and testing models.
        </p>
      )}

      {batchTestSummary && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            batchTestSummary.failed > 0
              ? "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400"
              : "border-green-500/30 bg-green-500/5 text-green-600 dark:text-green-400"
          }`}
        >
          {Number.isFinite(batchTestSummary.returned) ? (
            <>
              Imported {batchTestSummary.imported} new model(s) from {batchTestSummary.returned} returned by /models.
              {batchTestSummary.warning ? ` ${batchTestSummary.warning}` : ""}
            </>
          ) : batchTestSummary.type === "test-progress" ? (
            <>
              Saved Test All checkpoint: {batchTestSummary.completed}/{batchTestSummary.total} completed, {batchTestSummary.passed} passed, {batchTestSummary.failed} failed.
              Completed model results were restored from the database.
            </>
          ) : (
            <>
              Tested {batchTestSummary.total} models: {batchTestSummary.passed} passed, {batchTestSummary.failed} failed.
              Results are sorted by fastest successful reply.
            </>
          )}
        </div>
      )}

      {displayedModels.length > 0 && (
        <div className="flex w-full flex-col gap-2">
          {displayedModels.map(({ id, name, alias, source }) => (
            <ModelRow
              key={`${source}-${providerStorageAlias}/${id}`}
              model={{ id, name: name || id }}
              fullModel={`${providerDisplayAlias}/${id}`}
              copied={copied}
              onCopy={onCopy}
              onDeleteAlias={() => source === "custom" ? onDeleteCustomModel(id) : onDeleteAlias(alias)}
              onTest={
                modelTestHydratedProvider === providerStorageAlias && connections.length > 0
                  ? () => handleTestModel(id)
                  : undefined
              }
              testResult={modelTestResults[id]}
              isTesting={testingModelId === id}
              isCustom
              caps={getCaps?.(`${providerStorageAlias}/${id}`)}
              tokenLimits={getStoredTokenLimits?.(id)}
              onSaveTokenLimits={onSaveTokenLimits ? limits => onSaveTokenLimits(id, limits) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

CompatibleModelsSection.propTypes = {
  providerStorageAlias: PropTypes.string.isRequired,
  providerDisplayAlias: PropTypes.string.isRequired,
  modelAliases: PropTypes.object.isRequired,
  customModels: PropTypes.arrayOf(PropTypes.object),
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  onDeleteAlias: PropTypes.func.isRequired,
  onAddCustomModel: PropTypes.func.isRequired,
  onSaveTokenLimits: PropTypes.func,
  getStoredTokenLimits: PropTypes.func,
  getCaps: PropTypes.func,
  onImportModels: PropTypes.func.isRequired,
  onDeleteCustomModel: PropTypes.func.isRequired,
  onDeleteAllModels: PropTypes.func.isRequired,
  connections: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    isActive: PropTypes.bool,
  })).isRequired,
  isAnthropic: PropTypes.bool,
};
