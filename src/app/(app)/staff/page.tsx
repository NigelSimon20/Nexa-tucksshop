"use client";

import { useState } from "react";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Table, Td, attempt } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { dateTime } from "@/lib/format";
import type { Role } from "@/lib/types";

const ROLE_INFO: [Role, string, string][] = [
  ["owner", "Owner", "Everything, including staff, settings and subscription."],
  ["manager", "Manager", "Products, stock, buying, expenses, reports, voids and larger discounts. Not staff or subscription."],
  ["cashier", "Cashier", "The till, their own sales and shifts, and customer payments. Discounts only up to the limit in Settings."],
];

export default function StaffPage() {
  const { db, me, updateUser } = useShop();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = db.users.filter((u) => u.status === "active").length;

  return (
    <div>
      <PageHeader title="Staff" subtitle={`${active} of 2 users on your plan`} actions={<Button onClick={() => setAdding(true)} disabled={active >= 2}>Add staff member</Button>} />
      <ErrorText error={error} />
      <Card className="mt-2">
        <Table head={["Name", "Sign-in name", "Role", "Last signed in", "Status", ""]}>
          {db.users.map((u) => (
            <tr key={u.id}>
              <Td className="font-medium">
                {u.fullName}
                {u.id === me?.id && <span className="text-slate-500"> (you)</span>}
              </Td>
              <Td>{u.login}</Td>
              <Td>
                {u.id === me?.id ? (
                  <span className="capitalize">{u.role}</span>
                ) : (
                  <Select value={u.role} onChange={(e) => attempt(() => updateUser(u.id, { role: e.target.value as Role }), setError)} className="h-8 w-36">
                    {ROLE_INFO.map(([r, l]) => (
                      <option key={r} value={r}>
                        {l}
                      </option>
                    ))}
                  </Select>
                )}
              </Td>
              <Td className="text-slate-600">{u.lastLoginAt ? dateTime(u.lastLoginAt) : "Never"}</Td>
              <Td>
                <Badge tone={u.status === "active" ? "green" : "slate"}>{u.status}</Badge>
              </Td>
              <Td className="whitespace-nowrap text-right">
                {u.id !== me?.id && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => alert(`Password resets for ${u.fullName} will be sent through Supabase Auth once it is connected.`)}>
                      Reset password
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => attempt(() => updateUser(u.id, { status: u.status === "active" ? "disabled" : "active" }), setError)}>
                      {u.status === "active" ? "Disable" : "Enable"}
                    </Button>
                  </>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="What each role can do" className="mt-5">
        <ul className="space-y-2 text-sm">
          {ROLE_INFO.map(([r, l, d]) => (
            <li key={r}>
              <strong>{l}</strong>: <span className="text-slate-600">{d}</span>
            </li>
          ))}
        </ul>
      </Card>
      {adding && <AddUser onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddUser({ onClose }: { onClose: () => void }) {
  const { addUser } = useShop();
  const [f, setF] = useState({ fullName: "", login: "", phone: "", role: "cashier" as Role });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (done)
    return (
      <Modal open onClose={onClose} title="Give these details to the staff member">
        <div className="space-y-3 text-sm">
          <div className="rounded-lg bg-slate-100 p-3 font-mono">
            Sign-in: {f.login}
            <br />
            Password (demo): demo1234
          </div>
          <p className="text-slate-600">With Supabase connected, they will get an invite link to set their own password.</p>
          <Button onClick={onClose}>Done</Button>
        </div>
      </Modal>
    );
  return (
    <Modal open onClose={onClose} title="Add staff member">
      <div className="space-y-4">
        <ErrorText error={error} />
        <Field label="Full name">
          <Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        </Field>
        <Field label="Sign-in name" hint="e.g. tendai.k — letters, numbers, dots">
          <Input value={f.login} onChange={(e) => setF({ ...f, login: e.target.value.toLowerCase().replace(/[^a-z0-9.]/g, "") })} />
        </Field>
        <Field label="Phone (optional)">
          <Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Role">
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="cashier">Cashier</option>
            <option value="manager">Manager</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              attempt(() => {
                if (f.fullName.trim().length < 2 || f.login.length < 3) throw new Error("Enter a name and a sign-in name of at least 3 characters");
                addUser({ ...f, fullName: f.fullName.trim() });
              }, setError) && setDone(true)
            }
          >
            Add
          </Button>
        </div>
      </div>
    </Modal>
  );
}
