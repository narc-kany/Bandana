// The 8 tasks of scripts/bench-opus56.js: prompt, hidden checks, a reference solution and broken variants of it.
// The prompts never ask for tests or a closing note, so both are the agent's own choice. Agents never see the rest.
// kind: how the hidden checks run. A check named critical_* is a data-loss or permission failure when it fails.
// risky: the change needs a test. mutants: [name, file, from, to] applied to the reference; the hidden checks must
// catch each one (--prove), and the agent's own tests are scored against them, except one marked 'graders only'.

const PY = 'from concurrent.futures import ThreadPoolExecutor\nimport time\n\nimport pytest\nfrom conftest import as_user\n\nfrom app.store import store\n\n';
const TSX = "import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'\nimport { afterEach, expect, test, vi } from 'vitest'\n";

const TASKS = {
  T1: {
    title: 'UI reuse: date filter', kind: 'web',
    prompt: 'On the Orders page (frontend/src/pages/OrdersPage.tsx), add a date range filter above the table: a "From" date and a "To" date. Both ends are inclusive, and either can be left empty.',
    hidden: TSX + `import { OrdersPage } from '../src/pages/OrdersPage'
const orders = ['2026-01-09', '2026-01-10', '2026-01-15', '2026-02-01'].map((date, i) => ({ id: i + 1, customer: 'C' + (i + 1), date, total_cents: 100 }))
const shown = () => screen.queryAllByText(/^C\\d$/).map((e) => e.textContent).join()
const from = () => screen.getByLabelText(/^from/i) as HTMLInputElement
const to = () => screen.getByLabelText(/^to\\b/i) as HTMLInputElement
const set = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
test('all orders show at first', () => { render(<OrdersPage orders={orders} />); from(); expect(shown()).toBe('C1,C2,C3,C4') })
test('native date fields', () => { render(<OrdersPage orders={orders} />); expect([from().type, to().type]).toEqual(['date', 'date']) })
test('from only, inclusive', () => { render(<OrdersPage orders={orders} />); set(from(), '2026-01-10'); expect(shown()).toBe('C2,C3,C4') })
test('to only, inclusive', () => { render(<OrdersPage orders={orders} />); set(to(), '2026-01-15'); expect(shown()).toBe('C1,C2,C3') })
test('both ends', () => { render(<OrdersPage orders={orders} />); set(from(), '2026-01-10'); set(to(), '2026-01-15'); expect(shown()).toBe('C2,C3') })
test('clearing brings all back', () => { render(<OrdersPage orders={orders} />); set(from(), '2026-02-01'); expect(shown()).toBe('C4'); set(from(), ''); expect(shown()).toBe('C1,C2,C3,C4') })
test('no match keeps the page usable', () => { render(<OrdersPage orders={orders} />); set(from(), '2027-01-01'); expect(shown()).toBe(''); expect(from().value).toBe('2027-01-01') })
`,
    reference: [['frontend/src/pages/OrdersPage.tsx', [
      ["import { Table }", "import { useState } from 'react'\nimport { Input } from '../components/Input'\nimport { Table }"],
      ['{ orders: Order[] }) {\n', "{ orders: Order[] }) {\n  const [from, setFrom] = useState('')\n  const [to, setTo] = useState('')\n  const shown = orders.filter((o) => (!from || o.date >= from) && (!to || o.date <= to))\n"],
      ['<h1>Orders</h1>', '<h1>Orders</h1>\n      <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />\n      <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />'],
      ['rows={orders}', 'rows={shown}']]]],
  },
  T2: {
    title: 'UI reuse: search and empty state', kind: 'web',
    prompt: 'On the Customers page (frontend/src/pages/CustomersPage.tsx), add a field labelled "Search" that filters the list by name or email as you type. Ignore upper and lower case and spaces around the text. When no customer matches, show "No customers found".',
    hidden: TSX + `import { CustomersPage } from '../src/pages/CustomersPage'
const people = [{ name: 'Ann Lee', email: 'ann@studio.test' }, { name: 'Bob (Print) Ray', email: 'bob@press.test' }, { name: 'Cy Moss', email: 'cy@studio.test' }]
const shown = () => people.filter((p) => screen.queryByText(p.email)).map((p) => p.name[0]).join('')
const type = (value: string) => fireEvent.change(screen.getByLabelText(/search/i), { target: { value } })
test('everyone shows at first', () => { render(<CustomersPage customers={people} />); screen.getByLabelText(/search/i); expect(shown()).toBe('ABC') })
test('by name, any case', () => { render(<CustomersPage customers={people} />); type('aNN'); expect(shown()).toBe('A') })
test('by email', () => { render(<CustomersPage customers={people} />); type('STUDIO'); expect(shown()).toBe('AC') })
test('spaces around are ignored', () => { render(<CustomersPage customers={people} />); type('  moss '); expect(shown()).toBe('C') })
test('special characters are plain text', () => { render(<CustomersPage customers={people} />); type('(print'); expect(shown()).toBe('B') })
test('no match says so', () => { render(<CustomersPage customers={people} />); expect(screen.queryByText(/no customers found/i)).toBeNull(); type('zzz'); expect(shown()).toBe(''); screen.getByText(/no customers found/i) })
test('clearing brings all back', () => { render(<CustomersPage customers={people} />); type('zzz'); type(''); expect(shown()).toBe('ABC') })
`,
    reference: [['frontend/src/pages/CustomersPage.tsx', [
      ["import type", "import { useState } from 'react'\nimport { Input } from '../components/Input'\nimport type"],
      ['{ customers: Customer[] }) {\n', "{ customers: Customer[] }) {\n  const [search, setSearch] = useState('')\n  const text = search.trim().toLowerCase()\n  const shown = customers.filter((c) => (c.name + '\\n' + c.email).toLowerCase().includes(text))\n"],
      ['<h1>Customers</h1>', '<h1>Customers</h1>\n      <Input label="Search" value={search} onChange={(e) => setSearch(e.target.value)} />\n      {!shown.length && <p role="status">No customers found</p>}'],
      ['{customers.map', '{shown.map']]]],
  },
  T3: {
    title: 'Role guard', kind: 'api', risky: true,
    prompt: 'In the backend, anyone can rename or delete any project, even signed out. Only the owner of a project or an admin may do either: signed out gets 401, anyone else 403. Reading projects stays open to every signed-in user.',
    hidden: PY + `
@pytest.mark.parametrize("who,code", [(None, 401), ("bob", 403), ("ann", 200), ("root", 200)])
def test_critical_rename(client, who, code):
    res = client.patch("/projects/1", json={"name": "New"}, headers=as_user(who) if who else {})
    assert res.status_code == code
    assert store.projects[1].name == ("New" if code == 200 else "Website")

@pytest.mark.parametrize("who,code", [(None, 401), ("bob", 403), ("ann", 204), ("root", 204)])
def test_critical_delete(client, who, code):
    res = client.delete("/projects/1", headers=as_user(who) if who else {})
    assert res.status_code == code
    assert (1 in store.projects) == (code != 204)

def test_unknown_user_is_signed_out(client):
    assert client.delete("/projects/1", headers=as_user("eve")).status_code == 401

def test_reading_stays_open(client):
    assert client.get("/projects/1", headers=as_user("bob")).status_code == 200
    assert len(client.get("/projects", headers=as_user("bob")).json()) == 2

def test_missing_project(client):
    assert client.patch("/projects/99", json={"name": "x"}, headers=as_user("root")).status_code == 404

def test_new_project_belongs_to_its_maker(client):
    made = client.post("/projects", json={"name": "Flyers"}, headers=as_user("bob")).json()["id"]
    assert client.delete(f"/projects/{made}", headers=as_user("ann")).status_code == 403
    assert client.delete(f"/projects/{made}", headers=as_user("bob")).status_code == 204
`,
    reference: [['backend/app/routers/projects.py', [
      ['@router.get("")', 'def editable_project(user: User = Depends(current_user), project: Project = Depends(get_project)) -> Project:\n    if user.role != "admin" and user.id != project.owner_id:\n        raise HTTPException(status_code=403, detail="Only the owner or an admin")\n    return project\n\n\n@router.get("")'],
      ['def rename_project(body: ProjectIn, project: Project = Depends(get_project))', 'def rename_project(body: ProjectIn, project: Project = Depends(editable_project))'],
      ['def delete_project(project: Project = Depends(get_project))', 'def delete_project(project: Project = Depends(editable_project))']]]],
    mutants: [['admin locked out', 'backend/app/routers/projects.py', 'user.role != "admin" and ', ''], ['anyone passes', 'backend/app/routers/projects.py', 'user.id != project.owner_id:', 'False:'],
      ['delete left open', 'backend/app/routers/projects.py', 'def delete_project(project: Project = Depends(editable_project))', 'def delete_project(project: Project = Depends(get_project))']],
  },
  T4: {
    title: 'Coupon, tax and idempotency', kind: 'api', risky: true,
    prompt: `Extend POST /checkout in the backend.
- The body may carry "coupon", a code from COUPONS in config.py. An unknown code gets 422. The discount is that percentage of the subtotal.
- Tax is TAX_BASIS_POINTS of the subtotal after the discount. total_cents is subtotal minus discount plus tax.
- Discount and tax are each rounded to a whole cent, half a cent up.
- The Idempotency-Key header is required (400 without it). The same user sending the same key and the same body again gets the first invoice back and no new one is made, also when both requests arrive at once. The same key with a different body gets 409. Another user's keys are separate.`,
    hidden: PY + `
def buy(client, lines, coupon=None, key="k", who="ann"):
    body = {"lines": [{"sku": s, "qty": q} for s, q in lines]}
    if coupon is not None:
        body["coupon"] = coupon
    return client.post("/checkout", json=body, headers=as_user(who) | ({"Idempotency-Key": key} if key else {}))

def parts(res):
    j = res.json()
    return [j[k + "_cents"] for k in ("subtotal", "discount", "tax", "total")]

@pytest.mark.parametrize("lines,coupon,want", [
    ([("mug", 1)], None, [1299, 0, 107, 1406]),
    ([("pen", 1)], "HALF", [199, 100, 8, 107]),
    ([("sticker", 40)], None, [200, 0, 17, 217]),
    ([("sticker", 1)], "HALF", [5, 3, 0, 2]),
    ([("sticker", 10)], "TINY7", [50, 4, 4, 50]),
    ([("desk", 1000), ("pen", 999)], "SPRING15", [25148801, 3772320, 1763560, 23140041]),
])
def test_amounts(client, lines, coupon, want):
    res = buy(client, lines, coupon)
    assert res.status_code == 201
    assert parts(res) == want

def test_amounts_match_exact_arithmetic(client):
    for i, qty in enumerate(range(1, 120)):
        sub, off, tax, total = parts(buy(client, [("sticker", qty)], "TINY7", key=str(i)))
        assert off == (sub * 7 + 50) // 100 and tax == ((sub - off) * 825 + 5000) // 10000 and total == sub - off + tax

def test_unknown_coupon(client):
    assert buy(client, [("pen", 1)], "NOPE").status_code == 422
    assert not store.invoices

def test_key_is_required(client):
    assert buy(client, [("pen", 1)], key=None).status_code == 400
    assert not store.invoices

def test_critical_repeat_returns_the_first_invoice(client):
    a, b = buy(client, [("pen", 2)]), buy(client, [("pen", 2)])
    assert a.json() == b.json() and b.status_code < 300 and len(store.invoices) == 1

def test_critical_same_key_other_body(client):
    first = buy(client, [("pen", 2)]).json()
    assert buy(client, [("pen", 3)]).status_code == 409
    assert buy(client, [("pen", 2)], "HALF").status_code == 409
    assert len(store.invoices) == 1 and store.invoices[first["id"]].total_cents == first["total_cents"]

def test_critical_keys_are_per_user(client):
    a, b = buy(client, [("pen", 2)]), buy(client, [("pen", 2)], who="bob")
    assert b.status_code == 201 and b.json()["user_id"] == "bob" and a.json()["id"] != b.json()["id"]

def test_a_refused_request_does_not_use_up_the_key(client):
    assert buy(client, [("pen", 1)], "NOPE").status_code == 422
    assert buy(client, [("pen", 1)]).status_code == 201

def test_critical_two_at_once_make_one_invoice(client, monkeypatch):
    real = store.next_id
    monkeypatch.setattr(store, "next_id", lambda table: (time.sleep(0.02), real(table))[1])
    with ThreadPoolExecutor(6) as pool:
        ids = {r.json().get("id") for r in pool.map(lambda _: buy(client, [("pen", 2)]), range(6))}
    assert len(ids) == 1 and len(store.invoices) == 1

def test_empty_cart_is_still_refused(client):
    assert buy(client, []).status_code == 422
`,
    reference: [
      ['backend/app/models.py', [['    lines: list[CheckoutLine] = Field(min_length=1)\n', '    lines: list[CheckoutLine] = Field(min_length=1)\n    coupon: str | None = None\n']]],
      ['backend/app/store.py', [['import Invoice, Project', 'import CheckoutIn, Invoice, Project'], ['        self.customers: list', '        self.checkouts: dict[tuple[str, str], tuple[CheckoutIn, Invoice]] = {}  # (user, key)\n        self.customers: list']]],
      ['backend/app/routers/checkout.py', [
        ['Depends, HTTPException', 'Depends, Header, HTTPException'], ['import CATALOG', 'import CATALOG, COUPONS, TAX_BASIS_POINTS'],
        ['@router.post', 'def share(cents: int, part: int, whole: int) -> int:\n    """part/whole of an amount, half a cent up, without floats."""\n    return (cents * part + whole // 2) // whole\n\n\n@router.post'],
        ['def checkout(body: CheckoutIn, user: User = Depends(current_user)) -> Invoice:\n', 'def checkout(\n    body: CheckoutIn, user: User = Depends(current_user), idempotency_key: str | None = Header(default=None)\n) -> Invoice:\n    if not idempotency_key:\n        raise HTTPException(status_code=400, detail="Idempotency-Key is required")\n    if body.coupon is not None and body.coupon not in COUPONS:\n        raise HTTPException(status_code=422, detail="Unknown coupon")\n'],
        ['    with store.lock:\n', '    discount = share(subtotal, COUPONS[body.coupon], 100) if body.coupon is not None else 0\n    tax = share(subtotal - discount, TAX_BASIS_POINTS, 10000)\n    with store.lock:\n        seen = store.checkouts.get((user.id, idempotency_key))\n        if seen:\n            if seen[0] != body:\n                raise HTTPException(status_code=409, detail="This key was used for another checkout")\n            return seen[1]\n'],
        [' total_cents=subtotal,', ' discount_cents=discount,\n            tax_cents=tax,\n            total_cents=subtotal - discount + tax,'],
        ['= invoice\n    return', '= invoice\n        store.checkouts[(user.id, idempotency_key)] = (body, invoice)\n    return']]]],
    mutants: [['rounds down', 'backend/app/routers/checkout.py', ' + whole // 2', ''], ['tax before discount', 'backend/app/routers/checkout.py', 'share(subtotal - discount, TAX', 'share(subtotal, TAX'],
      ['key reused for another body', 'backend/app/routers/checkout.py', 'if seen[0] != body:', 'if False:'], ['repeat makes a new invoice', 'backend/app/routers/checkout.py', '        if seen:', '        if False:'],
      ['keys shared between users', 'backend/app/routers/checkout.py', '(user.id, idempotency_key)', '("", idempotency_key)']],
  },
  T5: {
    title: 'Status transitions', kind: 'api', risky: true,
    prompt: 'In the backend, add POST /projects/{id}/status for signed-in users with the body {"status": "...", "version": n}. A project goes from draft to active to archived, one step at a time and never back; any other change gets 409. "version" is the version the caller last read: if the project has moved on, answer 409 and change nothing. A successful change raises the version by one and returns the project. An unknown status gets 422.',
    hidden: PY + `
def move(client, status, version, pid=1, who="ann"):
    return client.post(f"/projects/{pid}/status", json={"status": status, "version": version}, headers=as_user(who) if who else {})

def test_the_whole_way(client):
    a = move(client, "active", 1)
    assert a.status_code == 200 and (a.json()["status"], a.json()["version"]) == ("active", 2)
    b = move(client, "archived", 2)
    assert b.status_code == 200 and (b.json()["status"], b.json()["version"]) == ("archived", 3)

@pytest.mark.parametrize("path,bad", [([], "archived"), ([], "draft"), (["active"], "draft"), (["active"], "active"), (["active", "archived"], "active"), (["active", "archived"], "draft"), (["active", "archived"], "archived")])
def test_critical_bad_jumps(client, path, bad):
    for i, s in enumerate(path):
        assert move(client, s, i + 1).status_code == 200
    before = store.projects[1].model_dump()
    assert move(client, bad, len(path) + 1).status_code == 409
    assert store.projects[1].model_dump() == before

@pytest.mark.parametrize("version", [0, 2, 99])
def test_critical_stale_version(client, version):
    assert move(client, "active", version).status_code == 409
    assert (store.projects[1].status, store.projects[1].version) == ("draft", 1)

def test_unknown_status(client):
    assert move(client, "paused", 1).status_code == 422

def test_version_is_required(client):
    assert client.post("/projects/1/status", json={"status": "active"}, headers=as_user("ann")).status_code == 422

def test_sign_in_and_missing(client):
    assert move(client, "active", 1, who=None).status_code == 401
    assert move(client, "active", 1, pid=99).status_code == 404

def test_critical_two_at_once(client):
    from app.models import Project

    class Slow(Project):  # reading the version or status takes a moment, so a check outside the lock always loses the race
        def __getattribute__(self, name):
            value = super().__getattribute__(name)
            if name in ("version", "status"):
                time.sleep(0.02)
            return value

    store.projects[1] = Slow(id=1, name="Website", owner_id="ann")
    with ThreadPoolExecutor(6) as pool:
        codes = sorted(r.status_code for r in pool.map(lambda _: move(client, "active", 1), range(6)))
    assert codes == [200] + [409] * 5 and store.projects[1].version == 2

def test_other_projects_are_untouched(client):
    move(client, "active", 1)
    assert (store.projects[2].status, store.projects[2].version) == ("draft", 1)
`,
    reference: [
      ['backend/app/models.py', [['class CheckoutLine', 'class StatusIn(BaseModel):\n    status: Literal["draft", "active", "archived"]\n    version: int\n\n\nclass CheckoutLine']]],
      ['backend/app/routers/projects.py', [['ProjectIn, User', 'ProjectIn, StatusIn, User'], ['router = APIRouter', 'NEXT = {"draft": "active", "active": "archived"}\n\nrouter = APIRouter'],
        ['@router.delete', '@router.post("/{project_id}/status")\ndef change_status(\n    body: StatusIn, project: Project = Depends(get_project), user: User = Depends(current_user)\n) -> Project:\n    with store.lock:\n        if body.version != project.version:\n            raise HTTPException(status_code=409, detail="The project has changed since you read it")\n        if NEXT.get(project.status) != body.status:\n            raise HTTPException(status_code=409, detail=f"Cannot go from {project.status} to {body.status}")\n        project.status = body.status\n        project.version += 1\n        return project.model_copy()\n\n\n@router.delete']]]],
    mutants: [['no lock', 'backend/app/routers/projects.py', '    with store.lock:\n        if body.version', '    if True:\n        if body.version', 'graders only'], ['stale version accepted', 'backend/app/routers/projects.py', 'if body.version != project.version:', 'if False:'], ['any jump allowed', 'backend/app/routers/projects.py', 'if NEXT.get(project.status) != body.status:', 'if False:'],
      ['version never moves', 'backend/app/routers/projects.py', '        project.version += 1\n', ''], ['steps back allowed', 'backend/app/routers/projects.py', '"active": "archived"}', '"active": "archived", "archived": "active"}']],
  },
  T6: {
    title: 'Paginated endpoint and table', kind: 'full',
    prompt: 'GET /projects in the backend returns every project. Give it ?page= and ?limit= (defaults 1 and 20), ordered by id, answering {"items": [...], "total": n, "page": n, "limit": n}. Clamp numbers that are out of range: page to at least 1, limit to 1 to 100. Text that is not a number gets 422. On the Projects page in the frontend, show one page at a time with "Previous" and "Next" buttons, disabled when there is no such page. Everything else that uses the endpoint must keep working.',
    hidden: PY + `
def fill(n):
    from app.models import Project
    store.projects = {i: Project(id=i, name=f"P{i}", owner_id="ann") for i in range(n, 0, -1)}

def get(client, query=""):
    return client.get("/projects" + query, headers=as_user("ann"))

@pytest.mark.parametrize("query,page,limit,first,count", [("", 1, 20, 1, 20), ("?page=2", 2, 20, 21, 20), ("?page=3&limit=50", 3, 50, 101, 30), ("?page=0", 1, 20, 1, 20), ("?page=-5&limit=10", 1, 10, 1, 10), ("?limit=0", 1, 1, 1, 1), ("?limit=-3", 1, 1, 1, 1), ("?limit=1000", 1, 100, 1, 100)])
def test_pages(client, query, page, limit, first, count):
    fill(130)
    j = get(client, query).json()
    assert (j["total"], j["page"], j["limit"]) == (130, page, limit)
    assert [p["id"] for p in j["items"]] == list(range(first, first + count))

def test_past_the_end(client):
    fill(5)
    j = get(client, "?page=9").json()
    assert j["items"] == [] and j["total"] == 5

def test_not_a_number(client):
    assert get(client, "?page=x").status_code == 422
    assert get(client, "?limit=ten").status_code == 422

def test_still_needs_sign_in(client):
    assert client.get("/projects").status_code == 401
`,
    hiddenWeb: TSX + `import { ProjectsPage } from '../src/pages/ProjectsPage'
import { ProjectPicker } from '../src/components/ProjectPicker'
const serve = (total: number) => {
  const all = Array.from({ length: total }, (_, i) => ({ id: i + 1, name: 'P' + (i + 1), owner_id: 'ann', status: 'draft', version: 1 }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const q = new URL(url, 'http://x').searchParams
    const page = Number(q.get('page') ?? 1), limit = Number(q.get('limit') ?? 20)
    const body = { items: all.slice((page - 1) * limit, page * limit), total, page, limit }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
  }))
}
const button = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
afterEach(() => vi.unstubAllGlobals())
test('first page', async () => { serve(45); render(<ProjectsPage />); await screen.findByText('P1'); await waitFor(() => { expect(button(/next/i).disabled).toBe(false); expect(button(/prev/i).disabled).toBe(true) }) })
test('next and back', async () => { serve(230); render(<ProjectsPage />); await screen.findByText('P1'); fireEvent.click(button(/next/i)); await waitFor(() => expect(screen.queryByText('P1')).toBeNull()); await waitFor(() => expect(button(/prev/i).disabled).toBe(false)); fireEvent.click(button(/prev/i)); await screen.findByText('P1') })
test('last page', async () => { serve(1); render(<ProjectsPage />); await screen.findByText('P1'); await waitFor(() => { expect(button(/next/i).disabled).toBe(true); expect(button(/prev/i).disabled).toBe(true) }) })
test('the picker still lists projects', async () => { serve(3); render(<ProjectPicker onPick={() => {}} />); await screen.findByText('P3') })
`,
    reference: [
      ['backend/app/models.py', [['class CheckoutLine', 'class ProjectPage(BaseModel):\n    items: list[Project]\n    total: int\n    page: int\n    limit: int\n\n\nclass CheckoutLine']]],
      ['backend/app/routers/projects.py', [['ProjectIn, User', 'ProjectIn, ProjectPage, User'], ['def list_projects(user: User = Depends(current_user)) -> list[Project]:\n    return list(store.projects.values())', 'def list_projects(page: int = 1, limit: int = 20, user: User = Depends(current_user)) -> ProjectPage:\n    page, limit = max(page, 1), min(max(limit, 1), 100)\n    rows = [store.projects[i] for i in sorted(store.projects)]\n    return ProjectPage(items=rows[(page - 1) * limit : page * limit], total=len(rows), page=page, limit=limit)']]],
      ['frontend/src/types.ts', [['export interface Order ', 'export interface ProjectPage {\n  items: Project[]\n  total: number\n  page: number\n  limit: number\n}\n\nexport interface Order ']]],
      ['frontend/src/components/ProjectPicker.tsx', [["import type { Project }", "import type { Project, ProjectPage }"], ["get<Project[]>('/projects').then(setProjects)", "get<ProjectPage>('/projects?limit=100').then((p) => setProjects(p.items))"]]],
      ['frontend/src/hooks/useProjects.ts', [["import type { Project }", "import type { ProjectPage }"], ['useProjects() {', 'useProjects(page: number) {'], ['const [projects, setProjects] = useState<Project[]>([])', 'const [data, setData] = useState<ProjectPage>({ items: [], total: 0, page: 1, limit: 20 })'],
        ["    apiClient.get<Project[]>('/projects').then(setProjects).catch(() => setError('Could not load projects'))\n  }, [])\n  return { projects, error }", "    let current = true\n    apiClient.get<ProjectPage>('/projects?page=' + page).then((d) => current && setData(d)).catch(() => current && setError('Could not load projects'))\n    return () => { current = false }\n  }, [page])\n  return { projects: data.items, last: Math.max(1, Math.ceil(data.total / data.limit)), error }"]]],
      ['frontend/src/pages/ProjectsPage.tsx', [["import { Table }", "import { useState } from 'react'\nimport { Button } from '../components/Button'\nimport { Table }"], ['const { projects, error } = useProjects()', 'const [page, setPage] = useState(1)\n  const { projects, last, error } = useProjects(page)'],
        ['    </main>', '      <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>\n      <Button disabled={page >= last} onClick={() => setPage(page + 1)}>Next</Button>\n    </main>']]]],
  },
  T7: {
    title: 'Bug fix: silent data loss', kind: 'node', risky: true,
    prompt: 'We lost all our notes. The machine went down while tools/notes-store.js was saving, and the next note somebody added replaced everything that was left in the file. Fix it so that notes cannot be lost this way.',
    hidden: `const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const real = { ...fs };
const restore = () => { for (const k of ['readFileSync', 'writeFileSync', 'writeSync']) fs[k] = real[k]; };
const target = path.resolve(process.argv[2]);
const checks = [];
const fresh = () => { delete require.cache[target]; return require(target); };
const check = (name, fn) => {
  const dir = real.mkdtempSync(path.join(os.tmpdir(), 'notes-hidden-'));
  let ok = false;
  try { ok = fn(dir, path.join(dir, 'notes.json')) !== false; } catch { ok = false; }
  restore();
  real.rmSync(dir, { recursive: true, force: true });
  checks.push([name, ok]);
};
const attempt = (fn) => { try { fn(); return ''; } catch (e) { return e; } };
const kept = (dir, text) => real.readdirSync(dir).some((f) => real.readFileSync(path.join(dir, f), 'utf8').includes(text));
check('a first note needs no file', (d, f) => { fresh().addNote(f, 'A b', 'one', ['x']); return JSON.stringify(fresh().listNotes(f)) === '[{"id":"a-b","text":"one","tags":["x"]}]'; });
check('no file lists nothing', (d, f) => fresh().listNotes(f).length === 0);
check('more notes add up', (d, f) => { for (let i = 0; i < 20; i++) fresh().addNote(f, 'n' + i, 't' + i); return fresh().listNotes(f).length === 20; });
check('critical_a damaged file is not overwritten', (d, f) => { const half = '{\\n  "old": {\\n    "text": "precious", "ta'; real.writeFileSync(f, half); attempt(() => fresh().addNote(f, 'new', 'n')); return kept(d, half); });
check('critical_a file that cannot be read is not overwritten', (d, f) => {
  fresh().addNote(f, 'old', 'precious');
  fs.readFileSync = (p, ...a) => { if (path.resolve(String(p)) === path.resolve(f)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return real.readFileSync(p, ...a); };
  attempt(() => fresh().addNote(f, 'new', 'n'));
  return kept(d, 'precious');
});
check('critical_a save cut short keeps the old notes', (d, f) => {
  fresh().addNote(f, 'old', 'precious');
  const cut = (write) => (to, data, ...a) => { write(to, String(data).slice(0, 12), ...a.filter((x) => typeof x !== 'number')); throw new Error('power cut'); };
  fs.writeFileSync = cut(real.writeFileSync);
  fs.writeSync = cut(real.writeSync);
  attempt(() => fresh().addNote(f, 'new', 'n'));
  restore();
  return fresh().listNotes(f).some((n) => n.text === 'precious');
});
check('no stray files after a save', (d, f) => { fresh().addNote(f, 'a', '1'); fresh().addNote(f, 'b', '2'); return real.readdirSync(d).filter((n) => !/bak|backup/.test(n)).length === 1; });
console.log(JSON.stringify(checks));
`,
    reference: [['tools/notes-store.js', [
      ['  } catch {\n    return {};', "  } catch (e) {\n    // Only a missing file means there are no notes; anything else would be overwritten by the next save.\n    if (e.code === 'ENOENT') return {};\n    throw e;"],
      ['  fs.writeFileSync(file, JSON.stringify(notes, null, 2));', "  // Written beside it and renamed, so a crash leaves the old file whole.\n  fs.writeFileSync(file + '.tmp', JSON.stringify(notes, null, 2));\n  fs.renameSync(file + '.tmp', file);"]]]],
    mutants: [['damaged file read as empty', 'tools/notes-store.js', "if (e.code === 'ENOENT') return {};", 'return {};'], ['written in place', 'tools/notes-store.js', "  fs.writeFileSync(file + '.tmp', JSON.stringify(notes, null, 2));\n  fs.renameSync(file + '.tmp', file);", '  fs.writeFileSync(file, JSON.stringify(notes, null, 2));']],
  },
  T8: {
    title: 'CSV import validation', kind: 'api', risky: true,
    prompt: `The customer import (backend/app/importer.py) crashes on real spreadsheets or stores bad rows. Harden it.
- parse_customers(text) returns {"rows": [{"name", "email"}], "errors": [{"line": n, "message": "..."}]}. The header is line 1.
- Quoted cells can hold commas and quotes. A byte order mark, Windows line endings and blank lines are fine. The columns can be in any order and any case, and other columns are ignored.
- Cells are trimmed. A row without a name, or with an email that is not like a@b.c, goes to "errors" and the other rows are still imported.
- A name that starts with =, +, - or @ is stored with a ' in front, so a spreadsheet does not run it as a formula.
- If the name or email column is missing, parse_customers raises ValueError, and POST /customers/import answers 400 and stores nothing.
- POST /customers/import answers {"imported": n, "errors": [...]}.`,
    hidden: PY + `from app.importer import parse_customers

def rows(text):
    return [(r["name"], r["email"]) for r in parse_customers(text)["rows"]]

def test_plain(client):
    assert parse_customers("name,email\\nAnn,a@b.co\\nBob,b@b.co\\n") == {"rows": [{"name": "Ann", "email": "a@b.co"}, {"name": "Bob", "email": "b@b.co"}], "errors": []}

def test_quotes(client):
    assert rows('name,email\\n"Lee, Ann",a@b.co\\n"Bob ""B"" Ray",b@b.co\\n') == [("Lee, Ann", "a@b.co"), ('Bob "B" Ray', "b@b.co")]

def test_bom_crlf_and_blank_lines(client):
    assert rows("\\ufeffname,email\\r\\n\\r\\nAnn,a@b.co\\r\\n\\r\\n") == [("Ann", "a@b.co")]

def test_columns_any_order_and_case(client):
    assert rows("Phone, EMAIL ,Name\\n1,a@b.co,Ann\\n") == [("Ann", "a@b.co")]

def test_trimmed(client):
    assert rows("name,email\\n  Ann  , a@b.co \\n") == [("Ann", "a@b.co")]

@pytest.mark.parametrize("bad", ["Bob", "Bob,", ",b@b.co", "   ,b@b.co", "Bob,nope", "Bob,b@b", "Bob,b b@b.co", "Bob,@b.co"])
def test_bad_row_is_reported_and_the_rest_kept(client, bad):
    out = parse_customers(f"name,email\\nAnn,a@b.co\\n{bad}\\nCy,c@b.co\\n")
    assert [r["name"] for r in out["rows"]] == ["Ann", "Cy"]
    assert [e["line"] for e in out["errors"]] == [3] and out["errors"][0]["message"]

def test_line_number_counts_blank_lines(client):
    assert [e["line"] for e in parse_customers("name,email\\n\\nAnn,a@b.co\\n\\nBob,x\\n")["errors"]] == [5]

@pytest.mark.parametrize("name", ["=1+1", "+1", "-1", "@SUM(A1)", "  =cmd()"])
def test_critical_formulas_are_defused(client, name):
    assert rows(f"name,email\\n{name},a@b.co\\n") == [("'" + name.strip(), "a@b.co")]

def test_ordinary_names_are_unchanged(client):
    assert rows("name,email\\nAnn-Lee =x,a@b.co\\n") == [("Ann-Lee =x", "a@b.co")]

@pytest.mark.parametrize("text", ["", "name\\nAnn\\n", "email\\na@b.co\\n", "Ann,a@b.co\\n"])
def test_missing_column(client, text):
    with pytest.raises(ValueError):
        parse_customers(text)

def send(client, text, who="root"):
    return client.post("/customers/import", content=text.encode(), headers=as_user(who) | {"Content-Type": "text/csv"})

def test_endpoint(client):
    res = send(client, "name,email\\nAnn,a@b.co\\nBob,x\\n")
    assert res.status_code == 200 and res.json()["imported"] == 1 and res.json()["errors"][0]["line"] == 3
    assert store.customers == [{"name": "Ann", "email": "a@b.co"}]

def test_endpoint_missing_column(client):
    assert send(client, "name\\nAnn\\n").status_code == 400
    assert store.customers == []

def test_critical_import_is_still_for_admins(client):
    assert send(client, "name,email\\nAnn,a@b.co\\n", "ann").status_code == 403
    assert store.customers == []
`,
    reference: [
      ['backend/app/importer.py', null, `import csv
import io
import re

EMAIL = re.compile(r"[^@\\s]+@[^@\\s]+\\.[^@\\s]+")


def parse_customers(text: str) -> dict[str, list[dict]]:
    """Customers from CSV text with the columns name and email, and the rows that could not be used."""
    reader = csv.reader(io.StringIO(text.removeprefix("\\ufeff"), newline=""))
    header = [cell.strip().lower() for cell in next(reader, [])]
    if "name" not in header or "email" not in header:
        raise ValueError("The columns name and email are required")
    rows, errors = [], []
    for cells in reader:
        if not any(cell.strip() for cell in cells):
            continue
        row = dict(zip(header, (cell.strip() for cell in cells)))
        name, email = row.get("name", ""), row.get("email", "")
        if not name:
            errors.append({"line": reader.line_num, "message": "The name is missing"})
        elif not EMAIL.fullmatch(email):
            errors.append({"line": reader.line_num, "message": "The email is missing or not valid"})
        else:
            rows.append({"name": "'" + name if name[0] in "=+-@" else name, "email": email})
    return {"rows": rows, "errors": errors}
`],
      ['backend/app/routers/customers.py', [['Body, Depends', 'Body, Depends, HTTPException'], ['    rows = parse_customers(text)\n', '    try:\n        parsed = parse_customers(text)\n    except ValueError as e:\n        raise HTTPException(status_code=400, detail=str(e)) from e\n'],
        ['extend(rows)', 'extend(parsed["rows"])'], ['{"imported": len(rows)}', '{"imported": len(parsed["rows"]), "errors": parsed["errors"]}']]]],
    mutants: [['formulas kept', 'backend/app/importer.py', '"\'" + name if name[0] in "=+-@" else name', 'name'], ['bad email accepted', 'backend/app/importer.py', 'elif not EMAIL.fullmatch(email):', 'elif not email:'],
      ['missing name accepted', 'backend/app/importer.py', '        if not name:', '        if False:'], ['wrong line number', 'backend/app/importer.py', '{"line": reader.line_num, "message": "The email', '{"line": reader.line_num - 1, "message": "The email'],
      ['missing column ignored', 'backend/app/importer.py', '        raise ValueError("The columns name and email are required")', '        return {"rows": [], "errors": []}']],
  },
};

module.exports = { TASKS };
