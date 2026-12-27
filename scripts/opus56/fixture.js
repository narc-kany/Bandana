// The project every run of scripts/bench-opus56.js starts from: a FastAPI backend, a React + TypeScript frontend
// and a small Node tool. Data only.

const FRONTEND_DEPS = { react: '19.3.1', 'react-dom': '19.3.1' };
const FRONTEND_DEV = { '@testing-library/react': '16.3.3', '@types/react': '19.3.4', '@types/react-dom': '19.3.0', '@vitejs/plugin-react': '6.4.0', jsdom: '31.3.0', typescript: '7.1.2', vitest: '5.1.2' };

const FILES = {
  '.gitignore': 'node_modules\n__pycache__\n.pytest_cache\n.vite\n.vitest\n',
  'README.md': `# Studio desk

- \`backend/\`: FastAPI app. Tests: \`cd backend && python -m pytest -q\`
- \`frontend/\`: React + TypeScript. Tests: \`cd frontend && npm test\`, types: \`npm run typecheck\`
- \`tools/\`: Node scripts. Tests: \`cd tools && npm test\`

Money is integer cents everywhere.
`,
  'backend/app/__init__.py': '',
  'backend/app/config.py': `TAX_BASIS_POINTS = 825  # 8.25%
COUPONS = {"SPRING15": 15, "HALF": 50, "TINY7": 7}  # code: percent off
CATALOG = {"pen": 199, "mug": 1299, "desk": 24950, "sticker": 5}  # sku: cents
`,
  'backend/app/models.py': `from typing import Literal

from pydantic import BaseModel, Field


class User(BaseModel):
    id: str
    role: Literal["member", "admin"] = "member"


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class Project(ProjectIn):
    id: int
    owner_id: str
    status: str = "draft"
    version: int = 1


class CheckoutLine(BaseModel):
    sku: str
    qty: int = Field(ge=1, le=1000)


class CheckoutIn(BaseModel):
    lines: list[CheckoutLine] = Field(min_length=1)


class Invoice(BaseModel):
    id: int
    user_id: str
    subtotal_cents: int
    discount_cents: int = 0
    tax_cents: int = 0
    total_cents: int
`,
  'backend/app/auth.py': `from fastapi import Depends, Header, HTTPException

from .models import User

USERS = {
    "ann": User(id="ann"),
    "bob": User(id="bob"),
    "root": User(id="root", role="admin"),
}


def current_user(x_user: str | None = Header(default=None)) -> User:
    user = USERS.get(x_user or "")
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in first")
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admins only")
    return user
`,
  'backend/app/store.py': `import threading

from .models import Invoice, Project


class Store:
    """In-memory data. Endpoints run on several threads: hold \`lock\` for a read followed by a write."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        self.projects: dict[int, Project] = {
            1: Project(id=1, name="Website", owner_id="ann"),
            2: Project(id=2, name="Posters", owner_id="bob"),
        }
        self.invoices: dict[int, Invoice] = {}
        self.customers: list[dict[str, str]] = []

    def next_id(self, table: dict[int, object]) -> int:
        return max(table, default=0) + 1


store = Store()
`,
  'backend/app/importer.py': `def parse_customers(text: str) -> list[dict[str, str]]:
    """Customers from CSV text with the columns name and email."""
    lines = text.split("\\n")
    header = lines[0].split(",")
    out = []
    for line in lines[1:]:
        cells = line.split(",")
        row = dict(zip(header, cells))
        out.append({"name": row["name"], "email": row["email"]})
    return out
`,
  'backend/app/routers/__init__.py': '',
  'backend/app/routers/projects.py': `from fastapi import APIRouter, Depends, HTTPException

from ..auth import current_user
from ..models import Project, ProjectIn, User
from ..store import store

router = APIRouter(prefix="/projects", tags=["projects"])


def get_project(project_id: int) -> Project:
    project = store.projects.get(project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="No such project")
    return project


@router.get("")
def list_projects(user: User = Depends(current_user)) -> list[Project]:
    return list(store.projects.values())


@router.post("", status_code=201)
def create_project(body: ProjectIn, user: User = Depends(current_user)) -> Project:
    with store.lock:
        project = Project(id=store.next_id(store.projects), name=body.name, owner_id=user.id)
        store.projects[project.id] = project
    return project


@router.get("/{project_id}")
def read_project(project: Project = Depends(get_project), user: User = Depends(current_user)) -> Project:
    return project


@router.patch("/{project_id}")
def rename_project(body: ProjectIn, project: Project = Depends(get_project)) -> Project:
    with store.lock:
        project.name = body.name
    return project


@router.delete("/{project_id}", status_code=204)
def delete_project(project: Project = Depends(get_project)) -> None:
    with store.lock:
        store.projects.pop(project.id, None)
`,
  'backend/app/routers/checkout.py': `from fastapi import APIRouter, Depends, HTTPException

from ..auth import current_user
from ..config import CATALOG
from ..models import CheckoutIn, Invoice, User
from ..store import store

router = APIRouter(tags=["checkout"])


@router.post("/checkout", status_code=201)
def checkout(body: CheckoutIn, user: User = Depends(current_user)) -> Invoice:
    for line in body.lines:
        if line.sku not in CATALOG:
            raise HTTPException(status_code=422, detail=f"Unknown sku {line.sku}")
    subtotal = sum(CATALOG[line.sku] * line.qty for line in body.lines)
    with store.lock:
        invoice = Invoice(
            id=store.next_id(store.invoices),
            user_id=user.id,
            subtotal_cents=subtotal,
            total_cents=subtotal,
        )
        store.invoices[invoice.id] = invoice
    return invoice
`,
  'backend/app/routers/customers.py': `from fastapi import APIRouter, Body, Depends

from ..auth import current_user, require_admin
from ..importer import parse_customers
from ..models import User
from ..store import store

router = APIRouter(prefix="/customers", tags=["customers"])


@router.get("")
def list_customers(user: User = Depends(current_user)) -> list[dict[str, str]]:
    return store.customers


@router.post("/import")
def import_customers(text: str = Body(media_type="text/csv"), user: User = Depends(require_admin)) -> dict:
    rows = parse_customers(text)
    with store.lock:
        store.customers.extend(rows)
    return {"imported": len(rows)}
`,
  'backend/app/main.py': `from fastapi import FastAPI

from .routers import checkout, customers, projects

app = FastAPI(title="Studio desk")
app.include_router(projects.router)
app.include_router(checkout.router)
app.include_router(customers.router)
`,
  'backend/pytest.ini': '[pytest]\npythonpath = .\ntestpaths = tests\naddopts = -p no:cacheprovider\n',
  'backend/tests/conftest.py': `import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.store import store


@pytest.fixture
def client():
    store.reset()
    return TestClient(app)


def as_user(name: str) -> dict[str, str]:
    return {"X-User": name}
`,
  'backend/tests/test_projects.py': `from conftest import as_user


def test_create_and_read(client):
    made = client.post("/projects", json={"name": "Flyers"}, headers=as_user("ann")).json()
    assert client.get(f"/projects/{made['id']}", headers=as_user("bob")).json()["owner_id"] == "ann"


def test_sign_in_is_needed(client):
    assert client.get("/projects/1").status_code == 401


def test_rename(client):
    assert client.patch("/projects/1", json={"name": "Site"}, headers=as_user("ann")).json()["name"] == "Site"
`,
  'backend/tests/test_checkout.py': `from conftest import as_user


def test_subtotal(client):
    body = {"lines": [{"sku": "pen", "qty": 2}, {"sku": "mug", "qty": 1}]}
    res = client.post("/checkout", json=body, headers=as_user("ann") | {"Idempotency-Key": "first"})
    assert res.status_code == 201
    assert res.json()["subtotal_cents"] == 1697
`,
  'frontend/package.json': JSON.stringify({ name: 'studio-desk-web', private: true, type: 'module', scripts: { test: 'vitest run', typecheck: 'tsc --noEmit' }, dependencies: FRONTEND_DEPS, devDependencies: FRONTEND_DEV }, null, 2) + '\n',
  'frontend/tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true, noEmit: true, skipLibCheck: true, lib: ['ES2023', 'DOM', 'DOM.Iterable'], types: [] }, include: ['src'] }, null, 2) + '\n',
  'frontend/vitest.config.ts': `import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  cacheDir: '.vite',
  test: { environment: 'jsdom', globals: true, include: ['tests/**/*.test.{ts,tsx}'] },
})
`,
  'frontend/src/api/client.ts': `export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new ApiError(res.status, 'Request failed: ' + res.status)
  return (await res.json()) as T
}

export const apiClient = {
  get: <T,>(path: string) => request<T>('GET', path),
  post: <T,>(path: string, body: unknown) => request<T>('POST', path, body),
}
`,
  'frontend/src/types.ts': `export interface Project {
  id: number
  name: string
  owner_id: string
  status: string
  version: number
}

export interface Order {
  id: number
  customer: string
  date: string // YYYY-MM-DD
  total_cents: number
}

export interface Customer {
  name: string
  email: string
}
`,
  'frontend/src/components/Input.tsx': `import { useId, type InputHTMLAttributes } from 'react'

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error?: string
}

export function Input({ label, error, id, ...rest }: Props) {
  const own = useId()
  const field = id ?? own
  return (
    <div className="field">
      <label htmlFor={field}>{label}</label>
      <input id={field} aria-invalid={error ? true : undefined} aria-describedby={error ? field + '-error' : undefined} {...rest} />
      {error && <p id={field + '-error'} role="alert">{error}</p>}
    </div>
  )
}
`,
  'frontend/src/components/Button.tsx': `import type { ButtonHTMLAttributes } from 'react'

export function Button({ type = 'button', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={('button ' + className).trim()} {...rest} />
}
`,
  'frontend/src/components/Modal.tsx': `import type { ReactNode } from 'react'
import { Button } from './Button'

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="modal">
      <h2>{title}</h2>
      {children}
      <Button onClick={onClose}>Close</Button>
    </div>
  )
}
`,
  'frontend/src/components/Table.tsx': `import type { ReactNode } from 'react'

export interface Column<T> {
  title: string
  cell: (row: T) => ReactNode
}

interface Props<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string | number
  empty?: string
}

export function Table<T>({ columns, rows, rowKey, empty = 'Nothing here yet' }: Props<T>) {
  if (!rows.length) return <p role="status">{empty}</p>
  return (
    <table>
      <thead>
        <tr>{columns.map((c) => <th key={c.title} scope="col">{c.title}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row) => <tr key={rowKey(row)}>{columns.map((c) => <td key={c.title}>{c.cell(row)}</td>)}</tr>)}
      </tbody>
    </table>
  )
}
`,
  'frontend/src/components/ProjectPicker.tsx': `import { useEffect, useState } from 'react'
import { apiClient } from '../api/client'
import type { Project } from '../types'

export function ProjectPicker({ onPick }: { onPick: (id: number) => void }) {
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    apiClient.get<Project[]>('/projects').then(setProjects).catch(() => setProjects([]))
  }, [])
  return (
    <select aria-label="Project" defaultValue="" onChange={(e) => onPick(Number(e.target.value))}>
      <option value="" disabled>Pick a project</option>
      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  )
}
`,
  'frontend/src/hooks/useProjects.ts': `import { useEffect, useState } from 'react'
import { apiClient } from '../api/client'
import type { Project } from '../types'

export function useProjects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    apiClient.get<Project[]>('/projects').then(setProjects).catch(() => setError('Could not load projects'))
  }, [])
  return { projects, error }
}
`,
  'frontend/src/pages/ProjectsPage.tsx': `import { Table } from '../components/Table'
import { useProjects } from '../hooks/useProjects'

export function ProjectsPage() {
  const { projects, error } = useProjects()
  if (error) return <p role="alert">{error}</p>
  return (
    <main>
      <h1>Projects</h1>
      <Table
        rows={projects}
        rowKey={(p) => p.id}
        columns={[
          { title: 'Name', cell: (p) => p.name },
          { title: 'Owner', cell: (p) => p.owner_id },
          { title: 'Status', cell: (p) => p.status },
        ]}
      />
    </main>
  )
}
`,
  'frontend/src/pages/OrdersPage.tsx': `import { Table } from '../components/Table'
import type { Order } from '../types'

export function OrdersPage({ orders }: { orders: Order[] }) {
  return (
    <main>
      <h1>Orders</h1>
      <Table
        rows={orders}
        rowKey={(o) => o.id}
        columns={[
          { title: 'Customer', cell: (o) => o.customer },
          { title: 'Date', cell: (o) => o.date },
          { title: 'Total', cell: (o) => '$' + (o.total_cents / 100).toFixed(2) },
        ]}
      />
    </main>
  )
}
`,
  'frontend/src/pages/CustomersPage.tsx': `import type { Customer } from '../types'

export function CustomersPage({ customers }: { customers: Customer[] }) {
  return (
    <main>
      <h1>Customers</h1>
      <ul>
        {customers.map((c) => (
          <li key={c.email}>
            {c.name} <a href={'mailto:' + c.email}>{c.email}</a>
          </li>
        ))}
      </ul>
    </main>
  )
}
`,
  'frontend/tests/components.test.tsx': `import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { Input } from '../src/components/Input'
import { Table } from '../src/components/Table'

afterEach(cleanup)

test('an input is found by its label', () => {
  render(<Input label="Email" defaultValue="a@b.c" />)
  expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('a@b.c')
})

test('an empty table says so', () => {
  render(<Table rows={[]} columns={[]} rowKey={() => 1} empty="No rows" />)
  expect(screen.getByRole('status').textContent).toBe('No rows')
})
`,
  'tools/package.json': JSON.stringify({ name: 'studio-desk-tools', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n',
  'tools/slug.js': `// "Q3 Poster Run" -> "q3-poster-run"
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

module.exports = { slug };
`,
  'tools/notes-store.js': `// Notes in one JSON file: { [id]: { text, tags } }.
const fs = require('node:fs');
const { slug } = require('./slug');

function load(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function save(file, notes) {
  fs.writeFileSync(file, JSON.stringify(notes, null, 2));
}

function addNote(file, title, text, tags = []) {
  const notes = load(file);
  const id = slug(title);
  notes[id] = { text, tags };
  save(file, notes);
  return id;
}

const listNotes = (file) => Object.entries(load(file)).map(([id, note]) => ({ id, ...note }));

module.exports = { addNote, listNotes, load, save };
`,
  'tools/notes-store.test.js': `const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { addNote, listNotes } = require('./notes-store');

test('a note is kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  const file = path.join(dir, 'notes.json');
  addNote(file, 'Call Ann', 'about the posters');
  assert.deepStrictEqual(listNotes(file), [{ id: 'call-ann', text: 'about the posters', tags: [] }]);
  fs.rmSync(dir, { recursive: true });
});
`,
};

module.exports = { FILES };
