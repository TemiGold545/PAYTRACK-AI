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
/* CUSTOMERS */

async function saveCustomer(e) {
  e.preventDefault();

  const payload = {
    business_id: businessId,
    name: $("customerName").value.trim(),
    email: $("customerEmail").value.trim() || null,
    phone: $("customerPhone").value.trim() || null,
    notes: $("customerNotes").value.trim() || null
  };

  const { error } = await db.from("customers").insert(payload);

  if (error) {
    message("customerMessage", error.message);
    return;
  }

  e.target.reset();
  closeDialog("customerDialog");
  await refreshData();
}

/* INVOICES */

async function saveInvoice(e) {
  e.preventDefault();

  const amount = Number($("invoiceAmount").value);

  if (!Number.isFinite(amount) || amount <= 0) {
    message("invoiceMessage", "Enter a valid positive amount.");
    return;
  }

  const payload = {
    business_id: businessId,
    customer_id: $("invoiceCustomer").value,
    invoice_number: $("invoiceNumber").value.trim(),
    issue_date: $("issueDate").value,
    due_date: $("dueDate").value,
    description: $("invoiceDescription").value.trim(),
    currency: $("invoiceCurrency").value,
    subtotal: amount,
    tax_amount: 0,
    total_amount: amount,
    amount_paid: 0,
    status: "unpaid"
  };

  const { error } = await db.from("invoices").insert(payload);

  if (error) {
    message("invoiceMessage", error.message);
    return;
  }

  e.target.reset();
  closeDialog("invoiceDialog");
  await refreshData();
}

/* PAYMENTS */

async function savePayment(e) {
  e.preventDefault();

  const invoice = invoices.find(
    x => x.id === $("paymentInvoice").value
  );

  const amount = Number($("paymentAmount").value);

  if (
    !invoice ||
    amount <= 0 ||
    amount > invoiceBalance(invoice)
  ) {
    message(
      "paymentMessage",
      "Payment must be greater than zero and no more than the outstanding balance."
    );
    return;
  }

  const { error } = await db.from("payments").insert({
    business_id: businessId,
    invoice_id: invoice.id,
    amount,
    currency: invoice.currency,
    method: $("paymentMethod").value,
    paid_at: $("paymentDate").value,
    status: "recorded"
  });

  if (error) {
    message("paymentMessage", error.message);
    return;
  }

  e.target.reset();
  closeDialog("paymentDialog");
  await refreshData();
}

/* AI POINTS */

async function refreshAIUsage() {
  if (!session || !businessId) return;

  try {
    const res = await fetch(
      `${API_BASE}/api/ai/usage?business_id=${encodeURIComponent(businessId)}`,
      {
        headers: {
          Authorization: `Bearer ${session.access_token}`
        }
      }
    );

    if (!res.ok) throw new Error("Could not load AI balance");

    aiUsage = await res.json();

    const plan = aiUsage.plan || "free";

    $("currentPlan").textContent =
      plan.charAt(0).toUpperCase() + plan.slice(1) + " plan";

    $("aiPoints").textContent =
      `${aiUsage.remaining} of ${aiUsage.limit} AI points remaining`;

    $("askAiBtn").disabled = aiUsage.remaining <= 0;

    $("askAiBtn").textContent =
      aiUsage.remaining > 0
        ? "Generate with AI · 1 point"
        : "Upgrade to continue";

    $("aiUsageNote").textContent =
      plan === "free"
        ? "Your 5 free AI points are a one-time allowance. Paid plan points refresh each billing month."
        : "Your AI points refresh monthly while your paid subscription is active.";

  } catch (error) {
    console.warn(error);
  }
}

/* AI ASSISTANT */

async function askAI() {
  const prompt = $("aiPrompt").value.trim();

  if (!prompt) return;

  $("askAiBtn").disabled = true;
  $("aiAnswer").classList.remove("hidden");
  $("aiAnswer").textContent = "Thinking...";

  try {
    const res = await fetch(`${API_BASE}/api/ai/assist`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`
      },
      body: JSON.stringify({
        prompt,
        business_id: businessId
      })
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.detail || "AI service unavailable");
    }

    $("aiAnswer").textContent = data.answer;

  } catch (error) {
    $("aiAnswer").textContent = error.message;

  } finally {
    await refreshAIUsage();

    if (aiUsage?.remaining > 0) {
      $("askAiBtn").disabled = false;
    }
  }
}
/* SUBSCRIPTION PLAN DISPLAY — READ ONLY; NO CHECKOUT OR PLAN ACTIVATION */

const planCatalog = [
  {
    code: "free",
    name: "Free",
    monthly: 0,
    annual: 0,
    points: "5 AI points",
    features: [
      "Basic dashboard",
      "Customer management",
      "Invoice management",
      "Payment tracking"
    ]
  },
  {
    code: "starter",
    name: "Starter",
    monthly: 9,
    annual: 90,
    points: "50 AI points per billing period",
    features: [
      "All Free features",
      "More AI assistance",
      "Business insights",
      "AI point renewal while active"
    ]
  },
  {
    code: "pro",
    name: "Pro",
    monthly: 19,
    annual: 190,
    points: "100 AI points per billing period",
    features: [
      "All Starter features",
      "Advanced AI assistance",
      "Detailed business insights",
      "AI point renewal while active"
    ],
    popular: true
  },
  {
    code: "business",
    name: "Business",
    monthly: 39,
    annual: 390,
    points: "1,000 AI points per billing period",
    features: [
      "All Pro features",
      "Higher AI allowance",
      "Advanced business tools",
      "AI point renewal while active"
    ]
  }
];

function formatPlanPrice(amount) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0
  }).format(Number(amount || 0));
}

function renderPlanCards() {
  const container = $("pricingGrid");
  if (!container) return;

  const catalog = availablePlans.length
    ? planCatalog.map(p => {
        const row = availablePlans.find(x => x.code === p.code);

        return row
          ? {
              ...p,
              monthly: Number(row.monthly_price),
              annual: Number(row.annual_price),
              name: row.name
            }
          : p;
      })
    : planCatalog;

  container.innerHTML = catalog.map(plan => {
    const price =
      billingInterval === "annual"
        ? plan.annual
        : plan.monthly;

    const intervalLabel =
      billingInterval === "annual"
        ? "/ year"
        : "/ month";

    const action =
      plan.code === "free"
        ? "Current free option"
        : `Select ${escapeHtml(plan.name)}`;

    return `<article class="plan-card ${plan.popular ? "featured" : ""}">
      ${plan.popular ? '<span class="popular">POPULAR</span>' : ""}
      <h3>${escapeHtml(plan.name)}</h3>
      <h2>${formatPlanPrice(price)} <small>${intervalLabel}</small></h2>
      ${
        billingInterval === "annual" && plan.annual > 0
          ? `<p>Equivalent to ${formatPlanPrice(plan.annual / 12)} per month, billed yearly</p>`
          : ""
      }
      <p>${escapeHtml(plan.points)}</p>
      <ul>
        ${plan.features.map(feature => `<li>${escapeHtml(feature)}</li>`).join("")}
      </ul>
      <button
        type="button"
        class="plan-select-btn"
        data-plan="${plan.code}"
        ${plan.code === "free" ? "disabled" : ""}
      >
        ${action}
      </button>
    </article>`;
  }).join("");

  container
    .querySelectorAll(".plan-select-btn:not(:disabled)")
    .forEach(button => {
      button.addEventListener("click", () =>
        showUpgradeMessage(button.dataset.plan)
      );
    });
}

async function refreshPlanInformation() {
  if (!db || !businessId) return;

  try {
    const [plansResult, subscriptionResult] = await Promise.all([
      db.from("plans")
        .select("code,name,monthly_price,annual_price,currency,active")
        .eq("active", true)
        .order("monthly_price"),

      db.from("subscriptions")
        .select(
          "status,billing_interval,current_period_start,current_period_end,cancel_at_period_end,plans(name,code)"
        )
        .eq("business_id", businessId)
        .order("created_at", { ascending: false })
        .limit(1)
    ]);

    if (plansResult.error) {
      console.warn("Plan list:", plansResult.error.message);
    } else {
      availablePlans = plansResult.data || [];
    }

    if (subscriptionResult.error) {
      console.warn(
        "Subscription status:",
        subscriptionResult.error.message
      );
    } else {
      currentSubscription =
        subscriptionResult.data?.[0] || null;
    }

    renderPlanCards();
    renderSubscriptionStatus();

  } catch (error) {
    console.warn(
      "Could not load plan information:",
      error
    );

    renderPlanCards();
  }
}

function renderSubscriptionStatus() {
  const statusText = $("subscriptionStatus");

  if (!statusText) return;

  if (!currentSubscription) {
    statusText.textContent =
      "Current subscription: Free plan. No paid subscription is recorded.";
    return;
  }

  const planName =
    currentSubscription.plans?.name || "Plan";

  const status =
    String(currentSubscription.status || "unknown");

  const end = currentSubscription.current_period_end
    ? new Date(
        currentSubscription.current_period_end
      ).toLocaleDateString()
    : "not set";

  statusText.textContent =
    `Subscription record: ${planName} · ${status} · Billing: ${currentSubscription.billing_interval || "monthly"} · Period ends: ${end}.`;
}

function showUpgradeMessage(plan) {
  const selected = planCatalog.find(
    item => item.code === plan
  );

  if (!selected) return;

  message(
    "upgradeMessage",
    `You selected ${selected.name} (${billingInterval}). This is a preview only: checkout is not connected, no payment has been made, and your plan has not changed.`
  );
}

/* APPLICATION STARTUP */

document.addEventListener("DOMContentLoaded", async () => {

  $("authForm").addEventListener("submit", authSubmit);

  $("toggleAuth").addEventListener("click", () => {
    signupMode = !signupMode;

    $("authSubmit").textContent =
      signupMode ? "Create account" : "Sign in";

    $("toggleAuth").textContent =
      signupMode
        ? "Already registered? Sign in"
        : "New here? Create an account";
  });

  $("customerForm").addEventListener("submit", saveCustomer);
  $("invoiceForm").addEventListener("submit", saveInvoice);
  $("paymentForm").addEventListener("submit", savePayment);

  $("customerAddBtn").onclick = () =>
    openDialog("customerDialog");

  $("invoiceAddBtn").onclick = $("newInvoiceBtn").onclick = () => {
    if (!customers.length) {
      alert("Add a customer first.");
      return;
    }

    $("invoiceNumber").value =
      "PT-" + Date.now().toString().slice(-7);

    $("issueDate").value = today();
    $("dueDate").value = today();

    openDialog("invoiceDialog");
  };

  $("paymentAddBtn").onclick = () => {
    if (!invoices.some(inv => invoiceBalance(inv) > 0)) {
      alert("There are no outstanding invoices.");
      return;
    }

    $("paymentDate").value = today();
    openDialog("paymentDialog");
  };

  $("paymentDate").value = today();

  $("askAiBtn").onclick = askAI;

  $("logoutBtn").onclick = async () => {
    await db.auth.signOut();
    session = null;
    showAuth();
  };

  document.querySelectorAll("[data-close]").forEach(button => {
    button.onclick = () =>
      closeDialog(button.dataset.close);
  });

  document.querySelectorAll(".nav-link").forEach(button => {
    button.onclick = () =>
      setView(button.dataset.view);
  });

  document.querySelectorAll("[data-goto]").forEach(button => {
    button.onclick = () =>
      setView(button.dataset.goto);
  });

  document.querySelectorAll("[data-billing-interval]").forEach(button => {
    button.onclick = () => {
      billingInterval = button.dataset.billingInterval;

      document
        .querySelectorAll("[data-billing-interval]")
        .forEach(item => {
          item.classList.toggle("active", item === button);

          item.setAttribute(
            "aria-pressed",
            item === button ? "true" : "false"
          );
        });

      renderPlanCards();
    };
  });

  $("menuBtn").onclick = () =>
    document.querySelector(".sidebar").classList.toggle("open");

  document.addEventListener("click", e => {
    const button = e.target.closest("[data-payment]");

    if (!button) return;

    const invoice = invoices.find(
      inv => inv.id === button.dataset.payment
    );

    if (!invoice) return;

    $("paymentInvoice").value = invoice.id;
    $("paymentAmount").max = invoiceBalance(invoice);
    $("paymentAmount").value = invoiceBalance(invoice);
    $("paymentDate").value = today();

    openDialog("paymentDialog");
  });

  if (!configured) {
    showAuth();

    message(
      "authMessage",
      "Setup required: add your Supabase URL and anon key in frontend.js."
    );

    return;
  }

  const { data } = await db.auth.getSession();

  session = data.session;
  await initialize();

  db.auth.onAuthStateChange((_event, newSession) => {
    session = newSession;

    if (!session) {
      showAuth();
    }
  });
});
