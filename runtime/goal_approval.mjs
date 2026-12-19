/**
 * LoopCraft OL — Goal Approval Gate, Free-Tier Infra Cost Plan & Delegated CLI Auth (Slice 3)
 * Zero stored secrets: checks existing local CLI sessions (gh, vercel, railway, flyctl, wrangler)
 * and prompts the user to log in via the vendor CLI if missing. Defaults strictly to $0/month free tiers.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertSafePathSegment,
  bindEnclave,
  canonicalPath,
  getHome,
  isUnsafeRootPath,
  resolveBin,
  resolveWorkspace
} from "./store.mjs";
import { generateDeployPlan } from "./deploy_advisor.mjs";
import { getGoal, saveGoalApproval } from "./goals.mjs";

const PROFILE_EXPLANATIONS = {
  observer: "Read-only recommendations & plans (no file writes or deploys).",
  governed: "Requires sign-off on plans/pushes; safe default for day-job repos.",
  patrol: "Automated local dev/QA with human gate before push/deploy.",
  autonomous: "End-to-end A-to-Z execution across approved capabilities until goal ships or budget cap hits."
};

const INFRA_CLI_CHECKS = [
  { id: "gh", name: "GitHub CLI", bin: "gh", whoami_args: ["auth", "status"], login_cmd: "gh auth login" },
  { id: "vercel", name: "Vercel CLI", bin: "vercel", whoami_args: ["whoami"], login_cmd: "vercel login" },
  { id: "railway", name: "Railway CLI", bin: "railway", whoami_args: ["whoami"], login_cmd: "railway login" },
  { id: "flyctl", name: "Fly.io CLI", bin: "flyctl", whoami_args: ["auth", "whoami"], login_cmd: "flyctl auth login" }
];

function checkDelegatedCliAuth({ env = process.env, skipExec = false } = {}) {
  return INFRA_CLI_CHECKS.map(spec => {
    const binPath = resolveBin(spec.bin, env);
    if (!binPath) {
      return {
        id: spec.id,
        name: spec.name,
        installed: false,
        authenticated: false,
        login_cmd: spec.login_cmd,
        status: "not_installed"
      };
    }
    if (skipExec) {
      return {
        id: spec.id,
        name: spec.name,
        installed: true,
        authenticated: false,
        login_cmd: spec.login_cmd,
        status: "installed_unchecked"
      };
    }
    try {
      const res = spawnSync(binPath, spec.whoami_args, {
        env,
        encoding: "utf8",
        shell: false,
        timeout: 4000
      });
      const ok = res.status === 0;
      return {
        id: spec.id,
        name: spec.name,
        installed: true,
        authenticated: ok,
        login_cmd: spec.login_cmd,
        status: ok ? "authenticated" : "login_required"
      };
    } catch {
      return {
        id: spec.id,
        name: spec.name,
        installed: true,
        authenticated: false,
        login_cmd: spec.login_cmd,
        status: "login_required"
      };
    }
  });
}

function buildFreeTierCostPlan(goal, deployPlan) {
  const stacks = new Set(deployPlan?.detected_stacks || []);
  const options = [];

  if (stacks.has("next") || stacks.has("react") || stacks.has("static")) {
    options.push({
      provider: "Vercel Hobby / Cloudflare Pages",
      role: "Frontend / Static / Edge API",
      monthly_usd: 0,
      tier: "Free Tier",
      why: "Zero upfront payment, instant git preview deploys, generous hobby bandwidth."
    });
  }
  if (stacks.has("django") || stacks.has("fastapi") || stacks.has("node") || stacks.has("express") || stacks.has("go") || options.length === 0) {
    options.push({
      provider: "Railway Trial / Fly.io Free Allowance / Render Free",
      role: "Backend / API / Workers",
      monthly_usd: 0,
      tier: "Free Tier",
      why: "Run MVP backend at $0/mo while validating demand; scale only after revenue/traction."
    });
  }
  if (stacks.has("postgres") || stacks.has("django") || stacks.has("prisma")) {
    options.push({
      provider: "Supabase Free / Neon Free Postgres",
      role: "Managed Postgres Database",
      monthly_usd: 0,
      tier: "Free Tier",
      why: "Free serverless Postgres with backups and zero monthly minimum during MVP."
    });
  }
  options.push({
    provider: "GitHub Actions Free",
    role: "CI/CD & Security Ratchet",
    monthly_usd: 0,
    tier: "Free Tier",
    why: "Automated npm test + gitleaks/trivy/osv checks on every PR at $0/mo."
  });

  const recommended = deployPlan?.recommended_target || (stacks.has("next") || stacks.has("react") ? "vercel" : "fly");

  return {
    free_tier_only_default: true,
    estimated_monthly_usd: 0,
    recommended_target: recommended,
    detected_stacks: [...stacks],
    required_env_keys: deployPlan?.required_env_vars || [],
    missing_infra_files: deployPlan?.missing_files || [],
    options,
    paid_warning: "Paid services are disabled by default. Uncheck 'Free tier only' and confirm 'Allow paid services' to authorize any recurring spend."
  };
}

function slugForFolder(title) {
  return String(title || "new-goal")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "new-goal";
}

function scaffoldGreenfieldRepo(goal, { targetDir, enclaveName, profile }) {
  const folderSlug = slugForFolder(goal.title);
  const rawDir = String(targetDir || "").trim() || path.join(getHome(), "Documents", "My_devs", folderSlug);
  const resolved = canonicalPath(rawDir);
  if (isUnsafeRootPath(resolved)) {
    const err = new Error(`Refusing to scaffold into unsafe root path '${resolved}'.`);
    err.statusCode = 400;
    throw err;
  }
  fs.mkdirSync(resolved, { recursive: true });

  if (!fs.existsSync(path.join(resolved, ".git"))) {
    spawnSync("git", ["init", "-b", "main"], { cwd: resolved, encoding: "utf8", shell: false, timeout: 10_000 });
  }
  const gitignorePath = path.join(resolved, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(gitignorePath, "node_modules/\n.env\n.env.*\n!.env.example\n.DS_Store\n__pycache__/\n.loop/\n", "utf8");
  }
  const readmePath = path.join(resolved, "README.md");
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      `# ${goal.title}\n\n${goal.summary || "Scaffolded by LoopCraft OL Goals."}\n`,
      "utf8"
    );
  }

  const enc = assertSafePathSegment(enclaveName || goal.enclave || folderSlug, "enclave name");
  bindEnclave({ name: enc, targetPath: resolved, profile: profile || goal.profile || "governed" });
  return { target_path: resolved, enclave: enc };
}

export function buildApprovalPlan(goalId, { defaultCwd = process.cwd(), checkAuth = true, env = process.env } = {}) {
  const goal = getGoal(goalId);
  if (!goal) {
    const err = new Error(`Goal '${goalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  const installedWs = resolveWorkspace(goal.target_path || defaultCwd);
  const installedProfile = installedWs?.profile || "governed";
  const hasPath = Boolean(goal.target_path && fs.existsSync(goal.target_path));

  let deployPlan = null;
  if (hasPath) {
    try {
      deployPlan = generateDeployPlan({
        enclave: goal.enclave || "default",
        repoDir: goal.target_path,
        target: "auto"
      });
    } catch {
      deployPlan = null;
    }
  }

  const costPlan = buildFreeTierCostPlan(goal, deployPlan);
  const authChecks = checkAuth ? checkDelegatedCliAuth({ env }) : checkDelegatedCliAuth({ env, skipExec: true });
  const suggestedFolder = goal.target_type === "greenfield" && !goal.target_path
    ? path.join(getHome(), "Documents", "My_devs", slugForFolder(goal.title))
    : goal.target_path;

  return {
    goal_id: goal.id,
    title: goal.title,
    target_type: goal.target_type,
    suggested_folder: suggestedFolder,
    installed_profile: installedProfile,
    goal_profile: goal.profile,
    profile_prompt: `Are you happy to stay in the '${goal.profile}' profile for this goal?`,
    profile_descriptions: PROFILE_EXPLANATIONS,
    autonomy_mode: goal.autonomy_mode,
    budget_cap_usd: goal.budget_cap_usd,
    cost_plan: costPlan,
    delegated_auth: authChecks,
    default_capabilities: {
      scaffold_repo: goal.target_type === "greenfield",
      write_code: true,
      run_qa_security: true,
      git_push_pr: goal.profile === "autonomous",
      provision_free_infra: goal.profile === "autonomous",
      allow_paid_services: false,
      ...(goal.approval?.capabilities || {})
    }
  };
}

export function approveGoal(goalId, input = {}, { env = process.env } = {}) {
  const goal = getGoal(goalId);
  if (!goal) {
    const err = new Error(`Goal '${goalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  if (input.profile_confirmed !== true) {
    const err = new Error("Please confirm the LoopCraft profile before approving this goal.");
    err.statusCode = 400;
    throw err;
  }

  const freeTierOnly = input.free_tier_only !== false;
  const caps = {
    scaffold_repo: Boolean(input.capabilities?.scaffold_repo),
    write_code: input.capabilities?.write_code !== false,
    run_qa_security: input.capabilities?.run_qa_security !== false,
    git_push_pr: Boolean(input.capabilities?.git_push_pr),
    provision_free_infra: Boolean(input.capabilities?.provision_free_infra),
    allow_paid_services: Boolean(input.capabilities?.allow_paid_services)
  };

  if (caps.allow_paid_services && freeTierOnly) {
    const err = new Error("To allow paid services, explicitly uncheck 'free_tier_only' as well.");
    err.statusCode = 400;
    throw err;
  }

  const goalPatch = {
    status: "approved",
    profile: input.profile || goal.profile,
    autonomy_mode: input.autonomy_mode || goal.autonomy_mode,
    budget_cap_usd: input.budget_cap_usd !== undefined ? input.budget_cap_usd : goal.budget_cap_usd
  };

  const shouldScaffold = Boolean(input.scaffold_now) || (goal.target_type === "greenfield" && !goal.target_path && caps.scaffold_repo);
  let scaffolded = null;
  if (shouldScaffold) {
    scaffolded = scaffoldGreenfieldRepo(goal, {
      targetDir: input.target_dir || "",
      enclaveName: input.enclave_name || "",
      profile: goalPatch.profile
    });
    goalPatch.target_path = scaffolded.target_path;
    goalPatch.target_type = "repo";
    goalPatch.enclave = scaffolded.enclave;
  }

  const plan = buildApprovalPlan(goal.id, { checkAuth: Boolean(input.check_auth), env });
  const updatedGoal = saveGoalApproval(goal.id, {
    profile_confirmed: true,
    free_tier_only: freeTierOnly,
    capabilities: caps,
    infra_plan: plan.cost_plan,
    auth_snapshot: plan.delegated_auth
  }, goalPatch);

  return {
    goal: updatedGoal,
    plan,
    scaffolded
  };
}
