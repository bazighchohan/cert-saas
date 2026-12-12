"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Input, Modal, useToast } from "@/components/ui";
import {
  canManageTargetRole,
  ORG_ROLES,
  PERMISSION_LABELS,
  PERMISSIONS,
  resolveEffectivePermissions,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  type OrgRole,
  type Permission,
  type PermissionsOverride,
} from "@/lib/permissions";
import {
  createStaffMemberAction,
  removeStaffMemberAction,
  resetStaffPasswordAction,
  toggleStaffDisabledAction,
  updateStaffMemberAction,
  type StaffOneTimeCredentials,
} from "./actions";
import type { StaffMemberListItem } from "./page";

export default function StaffManagementClient({
  org,
  members,
  events,
  maxStaff,
}: {
  org: {
    id: string;
    name: string;
    slug: string;
    role: OrgRole;
    permissionsOverride: PermissionsOverride;
    currentUserId: string;
  };
  members: StaffMemberListItem[];
  events: Array<{ id: string; title: string; slug: string }>;
  maxStaff: number;
}) {
  const router = useRouter();
  const { showToast } = useToast();

  const actorPermissions = useMemo(
    () => resolveEffectivePermissions(org.role, org.permissionsOverride),
    [org.role, org.permissionsOverride],
  );

  const assignableRoles = useMemo(
    () => ORG_ROLES.filter((r) => canManageTargetRole(org.role, r)),
    [org.role],
  );

  const activeStaffCount = members.filter((m) => !m.disabled).length;
  const activeOwnerCount = members.filter(
    (m) => m.role === "owner" && !m.disabled,
  ).length;
  const eventTitleById = useMemo(
    () => new Map(events.map((e) => [e.id, e.title])),
    [events],
  );

  // Add modal state
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newRole, setNewRole] = useState<OrgRole>("editor");
  const [newEventIds, setNewEventIds] = useState<string[]>([]);
  const [newOverrides, setNewOverrides] = useState<PermissionsOverride>({});
  const [creating, setCreating] = useState(false);

  // Edit modal state
  const [editTarget, setEditTarget] = useState<StaffMemberListItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<OrgRole>("editor");
  const [editEventIds, setEditEventIds] = useState<string[]>([]);
  const [editOverrides, setEditOverrides] = useState<PermissionsOverride>({});
  const [savingEdit, setSavingEdit] = useState(false);

  // One-time credentials modal (shown once after add or password reset)
  const [credentials, setCredentials] =
    useState<StaffOneTimeCredentials | null>(null);

  // Busy row ID for reset / disable / remove
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  function toggleEventId(
    current: string[],
    setFn: (next: string[]) => void,
    eventId: string,
  ) {
    setFn(
      current.includes(eventId)
        ? current.filter((id) => id !== eventId)
        : [...current, eventId],
    );
  }

  function toggleOverride(
    role: OrgRole,
    current: PermissionsOverride,
    setFn: (next: PermissionsOverride) => void,
    perm: Permission,
  ) {
    const roleDefault = ROLE_DEFAULT_PERMISSIONS[role].includes(perm);
    const currentEffective =
      current[perm] !== undefined ? current[perm]! : roleDefault;
    const nextEffective = !currentEffective;
    const next = { ...current };
    if (nextEffective === roleDefault) {
      delete next[perm];
    } else {
      next[perm] = nextEffective;
    }
    setFn(next);
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await createStaffMemberAction({
        displayName: newName,
        username: newUsername,
        role: newRole,
        eventIds:
          newRole === "scanner" && newEventIds.length > 0 ? newEventIds : null,
        permissionsOverride: newOverrides,
      });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      setAddOpen(false);
      setNewName("");
      setNewUsername("");
      setNewRole("editor");
      setNewEventIds([]);
      setNewOverrides({});
      if (res.credentials) {
        setCredentials(res.credentials);
      }
      showToast("Staff member created.", "success");
      router.refresh();
    } catch {
      showToast("Failed to create staff member.", "error");
    } finally {
      setCreating(false);
    }
  }

  function openEditModal(member: StaffMemberListItem) {
    setEditTarget(member);
    setEditName(member.displayName);
    setEditRole(member.role);
    setEditEventIds(member.eventIds ?? []);
    setEditOverrides(member.permissionsOverride);
  }

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      const res = await updateStaffMemberAction({
        memberId: editTarget.id,
        displayName: editName,
        role: editRole,
        eventIds:
          editRole === "scanner" && editEventIds.length > 0
            ? editEventIds
            : null,
        permissionsOverride: editOverrides,
      });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      setEditTarget(null);
      showToast("Staff member updated.", "success");
      router.refresh();
    } catch {
      showToast("Failed to update staff member.", "error");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleResetPassword(member: StaffMemberListItem) {
    setBusyMemberId(member.id);
    try {
      const res = await resetStaffPasswordAction({ memberId: member.id });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      if (res.credentials) {
        setCredentials(res.credentials);
      }
      showToast("Temporary password and 72h invite link generated.", "success");
      router.refresh();
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleToggleDisabled(member: StaffMemberListItem) {
    setBusyMemberId(member.id);
    try {
      const res = await toggleStaffDisabledAction({
        memberId: member.id,
        disabled: !member.disabled,
      });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      showToast(
        member.disabled ? "Staff member re-enabled." : "Staff member disabled.",
        "success",
      );
      router.refresh();
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleRemove(member: StaffMemberListItem) {
    if (
      !window.confirm(
        `Remove ${member.displayName} from ${org.name}? Their access will end immediately.`,
      )
    ) {
      return;
    }
    setBusyMemberId(member.id);
    try {
      const res = await removeStaffMemberAction({ memberId: member.id });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      showToast("Staff member removed.", "success");
      router.refresh();
    } finally {
      setBusyMemberId(null);
    }
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`Copied ${label}.`, "success");
    } catch {
      showToast("Copy failed.", "error");
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/dashboard/settings" className="hover:text-indigo-600">
              Settings
            </Link>
            <span>/</span>
            <span className="font-semibold text-slate-700">Staff &amp; Roles</span>
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">
            Staff &amp; Role-Based Access
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Active staff:{" "}
            <strong className="font-mono text-slate-900">
              {activeStaffCount} / {maxStaff}
            </strong>{" "}
            · Staff sign-in URL:{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-indigo-700">
              /o/{org.slug}/login
            </code>
          </p>
        </div>

        <Button
          size="sm"
          disabled={activeStaffCount >= maxStaff}
          onClick={() => setAddOpen(true)}
        >
          + Add Staff User
        </Button>
      </div>

      {/* Staff list */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Member</th>
                <th className="px-4 py-3">Role &amp; Scope</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((m) => {
                const isSelf = m.userId === org.currentUserId;
                const isLastOwner =
                  m.role === "owner" && !m.disabled && activeOwnerCount <= 1;
                const canManage = canManageTargetRole(org.role, m.role);
                const overrideCount = Object.keys(m.permissionsOverride).length;

                return (
                  <tr key={m.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3.5">
                      <div className="font-bold text-slate-900">
                        {m.displayName}
                        {isSelf && (
                          <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                            You
                          </span>
                        )}
                      </div>
                      {m.username && (
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          @{m.username}
                          {m.internalEmail ? ` · ${m.internalEmail}` : ""}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5">
                      <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold uppercase text-slate-800">
                        {ROLE_LABELS[m.role]}
                      </span>
                      {overrideCount > 0 && (
                        <span className="ml-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                          {overrideCount} override{overrideCount === 1 ? "" : "s"}
                        </span>
                      )}
                      {m.role === "scanner" && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Events:{" "}
                          {m.eventIds && m.eventIds.length > 0
                            ? m.eventIds
                                .map((id) => eventTitleById.get(id) ?? "Event")
                                .join(", ")
                            : "All events"}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3.5">
                      {m.disabled ? (
                        <span className="inline-flex rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                          Disabled
                        </span>
                      ) : m.lockedUntil ? (
                        <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                          Locked out
                        </span>
                      ) : m.mustChangePassword ? (
                        <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                          Password change required
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                          Active
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 text-right">
                      {canManage ? (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyMemberId !== null}
                            onClick={() => openEditModal(m)}
                          >
                            Edit
                          </Button>
                          {!isSelf && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={busyMemberId === m.id}
                                disabled={busyMemberId !== null}
                                onClick={() => handleResetPassword(m)}
                              >
                                Reset Password
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={
                                  busyMemberId !== null ||
                                  (isLastOwner && !m.disabled)
                                }
                                onClick={() => handleToggleDisabled(m)}
                              >
                                {m.disabled ? "Enable" : "Disable"}
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={busyMemberId !== null || isLastOwner}
                                onClick={() => handleRemove(m)}
                              >
                                Remove
                              </Button>
                            </>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Owner-managed
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Staff Modal */}
      <Modal
        open={addOpen}
        onClose={() => !creating && setAddOpen(false)}
        title="Add Staff User"
        description="Generates an internal sign-in address, strong temporary password, and 72-hour single-use invite link (shown once)."
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <Input
            label="Full Name"
            required
            placeholder="e.g. Sara Khan"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            disabled={creating}
          />
          <Input
            label="Username"
            required
            placeholder="e.g. sara.scanner"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            disabled={creating}
          />
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Role
            </label>
            <select
              value={newRole}
              onChange={(e) => {
                setNewRole(e.target.value as OrgRole);
                setNewOverrides({});
              }}
              className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {assignableRoles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]} — {ROLE_DESCRIPTIONS[r]}
                </option>
              ))}
            </select>
          </div>

          {newRole === "scanner" && events.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-800">
                Scanner Event Scope (leave all unchecked for all events)
              </p>
              <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                {events.map((ev) => (
                  <label
                    key={ev.id}
                    className="flex items-center gap-2 text-xs text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={newEventIds.includes(ev.id)}
                      onChange={() =>
                        toggleEventId(newEventIds, setNewEventIds, ev.id)
                      }
                    />
                    <span>{ev.title}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-800">
              Permission Overrides (only permissions you hold can be granted)
            </p>
            <div className="mt-2 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {PERMISSIONS.filter((p) => actorPermissions.has(p)).map((perm) => {
                const roleDefault =
                  ROLE_DEFAULT_PERMISSIONS[newRole].includes(perm);
                const checked =
                  newOverrides[perm] !== undefined
                    ? newOverrides[perm]!
                    : roleDefault;
                return (
                  <label
                    key={perm}
                    className="flex items-center gap-2 text-[11px] text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        toggleOverride(
                          newRole,
                          newOverrides,
                          setNewOverrides,
                          perm,
                        )
                      }
                    />
                    <span>{PERMISSION_LABELS[perm]}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAddOpen(false)}
              disabled={creating}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={creating}>
              Create Staff User
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Staff Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => !savingEdit && setEditTarget(null)}
        title={editTarget ? `Edit ${editTarget.displayName}` : "Edit Staff"}
        description="Update role, scanner event scope, and per-user permission overrides."
      >
        {editTarget && (
          <form onSubmit={handleEditSubmit} className="space-y-4">
            <Input
              label="Full Name"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              disabled={savingEdit}
            />
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Role
              </label>
              <select
                value={editRole}
                onChange={(e) => {
                  setEditRole(e.target.value as OrgRole);
                  setEditOverrides({});
                }}
                className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>

            {editRole === "scanner" && events.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-800">
                  Scanner Event Scope (leave all unchecked for all events)
                </p>
                <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                  {events.map((ev) => (
                    <label
                      key={ev.id}
                      className="flex items-center gap-2 text-xs text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={editEventIds.includes(ev.id)}
                        onChange={() =>
                          toggleEventId(editEventIds, setEditEventIds, ev.id)
                        }
                      />
                      <span>{ev.title}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-800">
                Permission Overrides
              </p>
              <div className="mt-2 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {PERMISSIONS.filter((p) => actorPermissions.has(p)).map(
                  (perm) => {
                    const roleDefault =
                      ROLE_DEFAULT_PERMISSIONS[editRole].includes(perm);
                    const checked =
                      editOverrides[perm] !== undefined
                        ? editOverrides[perm]!
                        : roleDefault;
                    return (
                      <label
                        key={perm}
                        className="flex items-center gap-2 text-[11px] text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            toggleOverride(
                              editRole,
                              editOverrides,
                              setEditOverrides,
                              perm,
                            )
                          }
                        />
                        <span>{PERMISSION_LABELS[perm]}</span>
                      </label>
                    );
                  },
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEditTarget(null)}
                disabled={savingEdit}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={savingEdit}>
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* One-Time Credentials Modal */}
      <Modal
        open={Boolean(credentials)}
        onClose={() => setCredentials(null)}
        title="Staff Credentials (Shown Once)"
        description="Save or share these credentials now. The temporary password and single-use 72-hour invite link cannot be viewed again."
      >
        {credentials && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              The staff member will be required to set a new password on first
              sign-in.
            </div>
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-mono">
              <div className="flex items-center justify-between gap-2">
                <span>Username: {credentials.username}</span>
                <button
                  type="button"
                  onClick={() => copyText("username", credentials.username)}
                  className="font-sans text-[11px] font-semibold text-indigo-600 hover:underline"
                >
                  Copy
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">
                  Internal Address: {credentials.internalEmail}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText("internal address", credentials.internalEmail)
                  }
                  className="font-sans text-[11px] font-semibold text-indigo-600 hover:underline"
                >
                  Copy
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Temp Password: {credentials.temporaryPassword}</span>
                <button
                  type="button"
                  onClick={() =>
                    copyText("temporary password", credentials.temporaryPassword)
                  }
                  className="font-sans text-[11px] font-semibold text-indigo-600 hover:underline"
                >
                  Copy
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">
                  72h Invite Link: {credentials.inviteUrl}
                </span>
                <button
                  type="button"
                  onClick={() => copyText("invite link", credentials.inviteUrl)}
                  className="font-sans text-[11px] font-semibold text-indigo-600 hover:underline"
                >
                  Copy
                </button>
              </div>
              <div className="text-[11px] text-slate-500">
                Org Login URL: {credentials.loginPath}
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <Button size="sm" onClick={() => setCredentials(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
