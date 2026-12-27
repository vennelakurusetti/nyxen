# NYXEN

Run node --env-file=.env server.mjs with Node 26. Open http://localhost:3000 or the configured PORT. Run node test.mjs for isolated tests.

## UPI only

Local checkout requires RAZORPAY_KEY_ID starting with rzp_test_ and RAZORPAY_KEY_SECRET. Use success@razorpay for a simulated UPI payment. No real payments or shipments occur. Test orders leave inventory and carts intact. Historical orders remain visible.

The production Docker build is preview only with checkout disabled. Before taking real orders, implement live UPI payment capture verification, inventory reservations and fulfillment. Configure HTTPS, PUBLIC_URL, ADMIN_EMAIL, ADMIN_PASSWORD and a persistent writable /data volume. Keep .env and SQLite files private. Shipping is ₹80 or free above ₹2,000.

The administrator email is a site login. The password comes from ADMIN_PASSWORD. Changing the email in .env alone would provision a second admin, so rename the database account as well. Customer inquiries use the separate mailto link in nyxen.html.

## Confirmation email

Install dependencies with npm ci. Set GMAIL_USER and GMAIL_APP_PASSWORD in .env and restart. Use a Google app password for the sending mailbox, never the normal account password. Keep both the database and .env private. After Razorpay confirms a captured UPI test payment, the store emails the registered account address. Sandbox messages are real emails, so use an address you control. No email is sent for unpaid orders. Orders confirmed without sender credentials do not send retroactively. Check My orders or Admin for email status. Sent means Gmail accepted the message. Temporary failures retry up to five times. Local tests use a mock mail transport.
