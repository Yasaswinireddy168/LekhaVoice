import sqlite3
from pathlib import Path
from flask import Flask, jsonify, render_template, request

app = Flask(__name__)

DB_PATH = Path(__file__).with_name("lekha_voice.db")


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                amount REAL NOT NULL,
                description TEXT NOT NULL,
                customer TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/api/transactions", methods=["GET"])
def get_transactions():
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM transactions ORDER BY id DESC"
    ).fetchall()
    conn.close()

    return jsonify([dict(row) for row in rows])


@app.route("/api/transactions", methods=["POST"])
def add_transaction():
    data = request.get_json(silent=True) or {}

    kind = data.get("kind", "")
    description = str(data.get("description", "")).strip()
    customer = str(data.get("customer", "")).strip()

    try:
        amount = float(data.get("amount", 0))
    except (ValueError, TypeError):
        return jsonify({"error": "Invalid amount"}), 400

    if kind not in ("sale", "expense", "credit", "payment"):
        return jsonify({"error": "Invalid transaction type"}), 400

    if amount <= 0 or not description:
        return jsonify({
            "error": "Amount and description are required"
        }), 400

    conn = get_db()

    cursor = conn.execute(
        """INSERT INTO transactions
           (kind, amount, description, customer)
           VALUES (?, ?, ?, ?)""",
        (kind, amount, description, customer)
    )

    conn.commit()
    transaction_id = cursor.lastrowid
    conn.close()

    return jsonify({
        "message": "Transaction saved",
        "id": transaction_id
    }), 201


# Delete a transaction
@app.route("/api/transactions/<int:transaction_id>", methods=["DELETE"])
def delete_transaction(transaction_id):
    conn = get_db()

    cursor = conn.execute(
        "DELETE FROM transactions WHERE id = ?",
        (transaction_id,)
    )

    conn.commit()
    conn.close()

    if cursor.rowcount == 0:
        return jsonify({"error": "Transaction not found"}), 404

    return jsonify({"message": "Transaction deleted successfully"})


# Calculate summary from transactions
def calculate_summary(conn, today=False):
    date_filter = ""
    if today:
        date_filter = """
            WHERE date(created_at, '+5 hours', '+30 minutes')
                  = date('now', '+5 hours', '+30 minutes')
        """

    rows = conn.execute(f"""
        SELECT kind, COALESCE(SUM(amount), 0) AS total
        FROM transactions
        {date_filter}
        GROUP BY kind
    """).fetchall()

    totals = {row["kind"]: row["total"] for row in rows}

    sales = totals.get("sale", 0)
    expenses = totals.get("expense", 0)

    # Calculate outstanding balances customer by customer
    balance_filter = ""
    if today:
        balance_filter = """
            AND date(created_at, '+5 hours', '+30 minutes')
                = date('now', '+5 hours', '+30 minutes')
        """

    balances = conn.execute(f"""
        SELECT customer,
               SUM(CASE WHEN kind = 'credit' THEN amount ELSE 0 END)
               -
               SUM(CASE WHEN kind = 'payment' THEN amount ELSE 0 END)
               AS balance
        FROM transactions
        WHERE customer != ''
        {balance_filter}
        GROUP BY customer
    """).fetchall()

    outstanding = sum(
        max(0, row["balance"] or 0)
        for row in balances
    )

    return {
        "sales": sales,
        "expenses": expenses,
        "estimated_profit": sales - expenses,
        "credit_outstanding": outstanding
    }


@app.route("/api/summary", methods=["GET"])
def get_summary():
    conn = get_db()
    summary = calculate_summary(conn)
    conn.close()

    return jsonify(summary)


@app.route("/api/today", methods=["GET"])
def get_today():
    conn = get_db()
    summary = calculate_summary(conn, today=True)
    conn.close()

    return jsonify(summary)


# Smart business questions
@app.route("/api/ask", methods=["POST"])
def ask_question():
    data = request.get_json(silent=True) or {}
    question = str(data.get("question", "")).strip().lower()

    if not question:
        return jsonify({"error": "Question is required"}), 400

    conn = get_db()

    is_today = "today" in question or "this day" in question

    date_filter = ""
    if is_today:
        date_filter = """
            AND date(created_at, '+5 hours', '+30 minutes')
                = date('now', '+5 hours', '+30 minutes')
        """

    # Who owes money?
    if any(word in question for word in ("owe", "owed", "money")):

        rows = conn.execute(f"""
            SELECT customer,
                   SUM(CASE WHEN kind = 'credit' THEN amount ELSE 0 END)
                   -
                   SUM(CASE WHEN kind = 'payment' THEN amount ELSE 0 END)
                   AS balance
            FROM transactions
            WHERE customer != ''
            {date_filter}
            GROUP BY customer
            HAVING balance > 0
        """).fetchall()

        conn.close()

        if rows:
            result = ", ".join(
                f"{row['customer']} owes ₹{row['balance']:.2f}"
                for row in rows
            )
            return jsonify({"answer": result})

        return jsonify({
            "answer": "Nobody currently owes money in your records."
        })

    # Fetch summary
    conn = get_db()
    summary = calculate_summary(conn, today=is_today)
    conn.close()

    period = "Today" if is_today else "Overall"

    # Sales
    if any(word in question for word in ("sales", "sold", "sell")):
        return jsonify({
            "answer": f"{period} sales are ₹{summary['sales']:.2f}."
        })

    # Expenses
    if any(word in question for word in ("expense", "spent")):
        return jsonify({
            "answer": f"{period} expenses are ₹{summary['expenses']:.2f}."
        })

    # Profit
    if any(word in question for word in ("profit", "earned", "earnings")):
        return jsonify({
            "answer": f"{period} estimated profit is ₹{summary['estimated_profit']:.2f}."
        })

    # Credit
    if any(word in question for word in ("credit", "balance")):
        return jsonify({
            "answer": f"{period} outstanding credit is ₹{summary['credit_outstanding']:.2f}."
        })

    # Full summary
    return jsonify({
        "answer": (
            f"{period} summary: "
            f"sales ₹{summary['sales']:.2f}, "
            f"expenses ₹{summary['expenses']:.2f}, "
            f"estimated profit ₹{summary['estimated_profit']:.2f}, "
            f"outstanding credit ₹{summary['credit_outstanding']:.2f}."
        )
    })


if __name__ == "__main__":
    init_db()
    app.run(host="0.0.0.0", port=5000, debug=False)