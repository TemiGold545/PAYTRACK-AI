/* PAYTRACK AI frontend */

// IMPORTANT: Keep your existing Supabase URL and anon key here.
const SUPABASE_URL = "https://mviitpwsplrobjzzetsd.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_k63zHR9HhNdTQ1CFYIq2KA__KVSeY-f";

// PAYTRACK AI deployed Render backend
const API_BASE = "https://paytrack-ai-qbqd.onrender.com";

const configured =
  !SUPABASE_URL.includes("YOUR_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

const db = configured
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

let session = null;
let businessId = null;
let business = null;
let customers = [];
let invoices = [];
let payments = [];
let signupMode = false;
let aiUsage = null;
let billingInterval = "monthly";
let availablePlans = [];
let currentSubscription = null;

const $ = id => document.getElementById(id);

const money = (value, currency = "USD") =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency
  }).format(Number(value || 0));

const today = () => new Date().toISOString().slice(0, 10);

const escapeHtml = value =>
  String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

function message(id, text) {
  const element = $(id);
  if (element) element.textContent = text;
}

function showAuth() {
  $("authView").classList.remove("hidden");
  $("appView").classList.add("hidden");
}

function showApp() {
  $("authView").classList.add("hidden");
  $("appView").classList.remove("hidden");
}

function setView(view) {
  const views = [
    "overview",
    "invoices",
    "customers",
    "payments",
    "assistant",
    "plans"
  ];

  views.forEach(v => {
    const panel = $(v + "Panel");
    if (panel) panel.classList.toggle("hidden", v !== view);
  });

  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });

  $("pageTitle").textContent =
    view.charAt(0).toUpperCase() + view.slice(1);

  document.querySelector(".sidebar")?.classList.remove("open");
}

function openDialog(id) {
  $(id).showModal();
}

function closeDialog(id) {
  $(id).close();
}

/* AUTHENTICATION */

async function authSubmit(e) {
  e.preventDefault();

  if (!db) {
    message(
      "authMessage",
      "Add your Supabase URL and anon key in frontend.js first."
    );
    return;
  }

  const email = $("email").value.trim();
  const password = $("password").value;

  $("authSubmit").disabled = true;
  message("authMessage", "Please wait...");

  try {
    const result = signupMode
      ? await db.auth.signUp({ email, password })
      : await db.auth.signInWithPassword({ email, password });

    $("authSubmit").disabled = false;

    if (result.error) {
      message("authMessage", result.error.message);
      return;
    }

    if (signupMode && !result.data.session) {
      message(
        "authMessage",
        "Account created. Check your email to confirm, then sign in."
      );
      return;
    }

    session = result.data.session;
    await initialize();

  } catch (error) {
    $("authSubmit").disabled = false;
    message("authMessage", error.message);
  }
}

async function initialize() {
  if (!session) {
    showAuth();
    return;
  }

  showApp();

  $("avatar").textContent =
    (session.user.email || "PT").slice(0, 2).toUpperCase();

  $("welcomeTitle").textContent = "Welcome back.";

  await loadWorkspace();
}

async function loadWorkspace() {
  const { data: members, error } = await db
    .from("business_members")
    .select("business_id,role,businesses(id,name,default_currency)")
    .eq("user_id", session.user.id)
    .eq("status", "active")
    .limit(1);

  if (error) {
    console.error(error);
    return;
  }

  if (!members?.length) {
    const name = prompt("Name your business workspace:", "My business");

    if (!name) {
      message(
        "authMessage",
        "Create a business workspace to continue."
      );
      return;
    }

    const { data: newBiz, error: bizErr } = await db
      .from("businesses")
      .insert({
        name,
        owner_id: session.user.id
      })
      .select()
      .single();

    if (bizErr) {
      alert(bizErr.message);
      return;
    }

    const { error: memberErr } = await db
      .from("business_members")
      .insert({
        business_id: newBiz.id,
        user_id: session.user.id,
        role: "owner",
        status: "active"
      });

    if (memberErr) {
      alert(memberErr.message);
      return;
    }

    business = newBiz;
    businessId = newBiz.id;

  } else {
    business = members[0].businesses;
    businessId = business.id;
  }

  $("businessName").textContent = business.name;

  await refreshData();
  await refreshAIUsage();
  await refreshPlanInformation();
}

/* BUSINESS DATA */

async function refreshData() {
  const [c, i, p] = await Promise.all([
    db.from("customers")
      .select("*")
      .eq("business_id", businessId)
      .order("created_at", { ascending: false }),

    db.from("invoices")
      .select("*,customers(name)")
      .eq("business_id", businessId)
      .order("created_at", { ascending: false }),

    db.from("payments")
      .select("*,invoices(invoice_number,currency)")
      .eq("business_id", businessId)
      .order("paid_at", { ascending: false })
  ]);

  if (c.error || i.error || p.error) {
    console.error(c.error || i.error || p.error);
    return;
  }

  customers = c.data || [];
  invoices = i.data || [];
  payments = p.data || [];

  renderAll();
}

function invoiceBalance(inv) {
  return Math.max(
    0,
    Number(inv.total_amount) - Number(inv.amount_paid || 0)
  );
}

function invoiceStatus(inv) {
  if (Number(inv.amount_paid) >= Number(inv.total_amount)) return "paid";
  if (Number(inv.amount_paid) > 0) return "partial";
  if (inv.due_date < today()) return "overdue";
  return inv.status || "unpaid";
}

function renderAll() {
  const currency = business?.default_currency || "USD";

  const total = invoices.reduce(
    (sum, item) => sum + Number(item.total_amount),
    0
  );

  const paid = invoices.reduce(
    (sum, item) => sum + Number(item.amount_paid || 0),
    0
  );

  $("totalInvoiced").textContent = money(total, currency);
  $("totalPaid").textContent = money(paid, currency);
  $("totalOutstanding").textContent = money(total - paid, currency);
  $("customerCount").textContent = customers.length;

  const recentRows = invoices.slice(0, 6).map(inv => `
    <tr>
      <td>${escapeHtml(inv.invoice_number)}</td>
      <td>${escapeHtml(inv.customers?.name || "—")}</td>
      <td>${money(inv.total_amount, inv.currency)}</td>
      <td><span class="pill ${invoiceStatus(inv)}">${invoiceStatus(inv)}</span></td>
      <td>${escapeHtml(inv.due_date)}</td>
    </tr>
  `).join("");

  $("recentInvoices").innerHTML = table(
    ["Invoice", "Customer", "Amount", "Status", "Due date"],
    recentRows
  );

  $("invoiceList").innerHTML = table(
    ["Invoice", "Customer", "Amount", "Paid", "Balance", "Status", "Action"],
    invoices.map(inv => `
      <tr>
        <td>${escapeHtml(inv.invoice_number)}</td>
        <td>${escapeHtml(inv.customers?.name || "—")}</td>
        <td>${money(inv.total_amount, inv.currency)}</td>
        <td>${money(inv.amount_paid, inv.currency)}</td>
        <td>${money(invoiceBalance(inv), inv.currency)}</td>
        <td><span class="pill ${invoiceStatus(inv)}">${invoiceStatus(inv)}</span></td>
        <td><button class="text-btn" data-payment="${inv.id}">Record payment</button></td>
      </tr>
    `).join("")
  );

  $("customerList").innerHTML = table(
    ["Customer", "Email", "Phone", "Added"],
    customers.map(c => `
      <tr>
        <td>${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.email || "—")}</td>
        <td>${escapeHtml(c.phone || "—")}</td>
        <td>${new Date(c.created_at).toLocaleDateString()}</td>
      </tr>
    `).join("")
  );

  $("paymentList").innerHTML = table(
    ["Invoice", "Amount", "Method", "Date"],
    payments.map(p => `
      <tr>
        <td>${escapeHtml(p.invoices?.invoice_number || "—")}</td>
        <td>${money(p.amount, p.invoices?.currency || currency)}</td>
        <td>${escapeHtml(p.method)}</td>
        <td>${escapeHtml(p.paid_at)}</td>
      </tr>
    `).join("")
  );

  $("invoiceCustomer").innerHTML =
    '<option value="">Choose a customer</option>' +
    customers.map(c => `
      <option value="${c.id}">${escapeHtml(c.name)}</option>
    `).join("");

  $("paymentInvoice").innerHTML =
    '<option value="">Choose an invoice</option>' +
    invoices
      .filter(inv => invoiceBalance(inv) > 0)
      .map(inv => `
        <option value="${inv.id}">
          ${escapeHtml(inv.invoice_number)} — ${money(invoiceBalance(inv), inv.currency)}
        </option>
      `).join("");
}

function table(headers, rows) {
  return rows
    ? `<table>
        <thead>
          <tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`
    : '<p class="empty">Nothing here yet. Add your first record to get started.</p>';
}
