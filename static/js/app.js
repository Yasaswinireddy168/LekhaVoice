const commandInput = document.getElementById("commandInput");
const sendBtn = document.getElementById("sendBtn");
const responseBox = document.getElementById("response");
const micBtn = document.getElementById("micBtn");
const voiceStatus = document.getElementById("voiceStatus");
const refreshBtn = document.getElementById("refreshBtn");
const transactionList = document.getElementById("transactionList");

const money = value =>
    "₹" + Number(value || 0).toLocaleString("en-IN", {
        maximumFractionDigits: 2
    });

function speak(text) {
    if (!("speechSynthesis" in window)) return;

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";

    window.speechSynthesis.speak(utterance);
}

function showResponse(text) {
    responseBox.textContent = text;
}


// Load dashboard
async function loadDashboard() {
    try {
        const [summaryRes, transactionsRes] = await Promise.all([
            fetch("/api/summary"),
            fetch("/api/transactions")
        ]);

        if (!summaryRes.ok || !transactionsRes.ok) {
            throw new Error("Could not load dashboard");
        }

        const summary = await summaryRes.json();
        const transactions = await transactionsRes.json();

        document.getElementById("sales").textContent =
            money(summary.sales);

        document.getElementById("expenses").textContent =
            money(summary.expenses);

        document.getElementById("profit").textContent =
            money(summary.estimated_profit);

        document.getElementById("credit").textContent =
            money(summary.credit_outstanding);

        renderTransactions(transactions);

    } catch (error) {
        showResponse("Unable to load data. Please refresh.");
    }
}


// Display transactions with Delete buttons
function renderTransactions(transactions) {
    if (!transactions.length) {
        transactionList.innerHTML =
            '<p class="empty">No transactions yet. Start by speaking!</p>';
        return;
    }

    transactionList.innerHTML = transactions.slice(0, 12).map(item => {
        const safeDescription = escapeHTML(item.description);
        const safeCustomer = escapeHTML(item.customer || "");
        const type = escapeHTML(item.kind);
        const date = escapeHTML(item.created_at || "");

        return `
            <div class="transaction">
                <div class="transaction-info">
                    <h4>${safeDescription}</h4>
                    <p>${type.toUpperCase()}${safeCustomer ? " • " + safeCustomer : ""} • ${date}</p>
                </div>

                <div class="transaction-amount ${type}">
                    ${money(item.amount)}
                </div>

                <button
                    class="delete-btn"
                    data-id="${item.id}"
                    title="Delete transaction"
                    style="margin-left:10px; background:#e74c3c; color:white; border:none; padding:8px 12px; border-radius:6px; cursor:pointer;"
                >
                    Delete
                </button>
            </div>
        `;
    }).join("");
}


// Delete transaction handler
transactionList.addEventListener("click", async event => {
    const deleteButton = event.target.closest(".delete-btn");

    if (!deleteButton) return;

    const transactionId = deleteButton.dataset.id;

    if (!window.confirm("Are you sure you want to delete this transaction?")) {
        return;
    }

    try {
        deleteButton.disabled = true;

        const res = await fetch(`/api/transactions/${transactionId}`, {
            method: "DELETE"
        });

        const result = await res.json();

        if (!res.ok) {
            throw new Error(result.error || "Unable to delete transaction");
        }

        showResponse("Transaction deleted successfully!");

        await loadDashboard();

    } catch (error) {
        showResponse(error.message || "Could not delete transaction.");
        deleteButton.disabled = false;
    }
});


// Protect displayed text
function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[char]));
}


// Transaction parser
function parseCommand(raw) {
    const text = raw.toLowerCase().trim();

    // Extract amount
    const amountMatch = text.match(
        /(?:₹|rs\.?|rupees?\s*)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:rupees?|rs\.?|₹)/i
    );

    if (!amountMatch) return null;

    const amount = Number(amountMatch[1] || amountMatch[2]);

    let kind;

    // Detect payments
    if (/\b(paid back|received payment|collected|repaid|payment received)\b/i.test(text) ||
        /^[a-z]+\s+paid\b/i.test(text)) {
        kind = "payment";

    // Detect credit
    } else if (/\b(credit|on credit|borrowed|gave credit|due|owed|lent)\b/i.test(text)) {
        kind = "credit";

    // Detect expenses
    } else if (/\b(spent|expense|bought|purchase|paid for|cost|recharge|bill)\b/i.test(text)) {
        kind = "expense";

    // Detect sales
    } else if (/\b(sold|sale|sales|selling|income|earned)\b/i.test(text)) {
        kind = "sale";

    } else {
        return null;
    }

    // Extract customer
    let customer = "";

    const customerPatterns = [
        /\b(?:gave|lent|credit to|borrowed from|collected from|repaid to|paid back to|received payment from)\s+([a-z]+)\b/i,
        /\b([a-z]+)\s+(?:paid back|repaid|paid)\b/i
    ];

    for (const pattern of customerPatterns) {
        const match = text.match(pattern);

        if (match) {
            customer = match[1].charAt(0).toUpperCase() +
                       match[1].slice(1);
            break;
        }
    }

    // Clean description
    let description = raw.trim();

    description = description.replace(
        /(?:₹|rs\.?|rupees?\s*)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:rupees?|rs\.?|₹)/ig,
        ""
    ).trim();

    description = description.replace(
        /\b(sold|sale|sales|selling|income|earned|spent|expense|bought|purchase|paid for|cost|recharge|bill|credit|on credit|borrowed|gave credit|due|owed|paid back|received payment|collected|repaid|payment received|lent|gave|for|of|the|a|an|from|to)\b/ig,
        ""
    ).trim();

    description = description.replace(/^[\s.,:;-]+|[\s.,:;-]+$/g, "");

    if (!description) description = "General transaction";

    return {
        kind,
        amount,
        description,
        customer
    };
}


// Answer business questions
async function answerBusinessQuestion(text) {
    const lower = text.toLowerCase();

    // Customers who owe money
    if (/\b(who owes|owe me|owes me|customers owe|money owed)\b/i.test(lower)) {
        const res = await fetch("/api/ask", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ question: text })
        });

        const data = await res.json();

        if (!res.ok) {
            throw new Error(data.error || "Unable to answer");
        }

        return data.answer;
    }

    const isToday = /\b(today|this day)\b/i.test(lower);
    const endpoint = isToday ? "/api/today" : "/api/summary";

    const res = await fetch(endpoint);

    if (!res.ok) {
        throw new Error("Summary could not be loaded");
    }

    const data = await res.json();
    const period = isToday ? "Today" : "Overall";

    if (/\b(expenses?|spent)\b/i.test(lower) &&
        !/\b(sales|profit|credit|balance)\b/i.test(lower)) {
        return `${period}, your recorded expenses are ${money(data.expenses)}.`;
    }

    if (/\b(credit|owed|owe|money)\b/i.test(lower) &&
        !/\b(sales|expenses?|profit)\b/i.test(lower)) {
        return `${period}, outstanding credit is ${money(data.credit_outstanding)}.`;
    }

    if (/\b(profit|earned|earnings)\b/i.test(lower) &&
        !/\b(sales|expenses?|credit|balance)\b/i.test(lower)) {
        return `${period}, your estimated profit is ${money(data.estimated_profit)}.`;
    }

    return `${period}: sales ${money(data.sales)}, expenses ${money(data.expenses)}, estimated profit ${money(data.estimated_profit)}, and outstanding credit ${money(data.credit_outstanding)}.`;
}


// Main command processor
async function processCommand(raw) {
    const text = raw.trim();

    if (!text) return;

    const lower = text.toLowerCase();

    // Detect questions
    const isQuestion =
        /\b(summary|how much|total|profit|sales|expenses|credit|balance|earned|earnings|owed|owe|owes|money|who owes)\b/i.test(lower) &&
        !/\b(sold|spent|bought|paid for|gave|lent|borrowed|collected|repaid|paid back|received payment)\b/i.test(lower);

    if (isQuestion) {
        try {
            const answer = await answerBusinessQuestion(text);
            showResponse(answer);
            speak(answer);
            return;
        } catch (error) {
            showResponse("Unable to retrieve your business information.");
            return;
        }
    }

    // Parse transaction
    const parsed = parseCommand(text);

    if (!parsed) {
        const help =
            "I couldn't understand that transaction. " +
            "Try: I sold rice for 500 rupees, or I spent 200 rupees.";

        showResponse(help);
        speak(help);
        return;
    }

    const details =
        `Type: ${parsed.kind}\n` +
        `Amount: ${money(parsed.amount)}\n` +
        `Description: ${parsed.description}\n` +
        `Customer: ${parsed.customer || "None"}`;

    if (!window.confirm("Please confirm this transaction:\n\n" + details)) {
        showResponse("Transaction cancelled.");
        return;
    }

    try {
        const res = await fetch("/api/transactions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(parsed)
        });

        const result = await res.json();

        if (!res.ok) {
            showResponse(result.error || "Unable to save transaction.");
            return;
        }

        const success =
            `${parsed.kind} of ${money(parsed.amount)} saved for ${parsed.description}.`;

        showResponse(success);
        speak(success);

        commandInput.value = "";

        await loadDashboard();

    } catch (error) {
        showResponse("Could not connect to LekhaVoice.");
    }
}


// Send button
sendBtn.addEventListener("click", () => {
    processCommand(commandInput.value);
});


// Enter key
commandInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        processCommand(commandInput.value);
    }
});


// Refresh dashboard
refreshBtn.addEventListener("click", async () => {
    showResponse("Refreshing dashboard...");

    await loadDashboard();

    showResponse("Dashboard refreshed successfully!");
});


// Voice input
const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

if (SpeechRecognition) {
    const recognition = new SpeechRecognition();

    recognition.lang = "en-IN";
    recognition.continuous = false;
    recognition.interimResults = false;

    micBtn.addEventListener("click", () => {
        try {
            recognition.start();
            voiceStatus.textContent = "Listening... Speak now!";
        } catch (error) {
            voiceStatus.textContent = "Please wait and try again.";
        }
    });

    recognition.onresult = event => {
        const spokenText = event.results[0][0].transcript;

        commandInput.value = spokenText;
        voiceStatus.textContent = "Heard: " + spokenText;

        processCommand(spokenText);
    };

    recognition.onerror = event => {
        voiceStatus.textContent =
            "Voice error: " + event.error + ". Try typing instead.";
    };

    recognition.onend = () => {
        if (voiceStatus.textContent === "Listening... Speak now!") {
            voiceStatus.textContent = "Tap the microphone to speak";
        }
    };

} else {
    micBtn.disabled = true;
    voiceStatus.textContent =
        "Speech recognition isn't supported here. Try Chrome.";
}


// Load dashboard on startup
loadDashboard();