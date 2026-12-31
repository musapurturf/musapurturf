import axios from "axios";
import { connectDB } from "./mongodb";
import BkashToken from "../models/BkashToken";

const getBkashConfig = () => {
  const baseUrl = (process.env.BKASH_BASE_URL || "").trim().replace(/\/+$/, "");
  const isV2 = /\/v2(\/|$)/i.test(baseUrl);

  return {
    baseUrl,
    isV2,
    username: process.env.BKASH_USERNAME,
    password: process.env.BKASH_PASSWORD,
    appKey: process.env.BKASH_APP_KEY,
    appSecret: process.env.BKASH_APP_SECRET,
  };
};

const getEndpoints = (baseUrl, isV2) => {
  if (isV2) {
    return {
      grantToken: `${baseUrl}/tokenized-checkout/auth/grant-token`,
      refreshToken: `${baseUrl}/tokenized-checkout/auth/refresh-token`,
      createPayment: `${baseUrl}/tokenized-checkout/payment/create`,
      executePayment: `${baseUrl}/tokenized-checkout/payment/execute`,
      queryPayment: `${baseUrl}/tokenized-checkout/payment/status`,
      searchTransaction: `${baseUrl}/tokenized-checkout/general/search-transaction`,
      refundPayment: `${baseUrl}/tokenized-checkout/refund/payment/transaction`,
      refundPaymentFallback: `${baseUrl}/tokenized-checkout/payment/refund`,
    };
  }

  return {
    grantToken: `${baseUrl}/tokenized/checkout/token/grant`,
    refreshToken: `${baseUrl}/tokenized/checkout/token/refresh`,
    createPayment: `${baseUrl}/tokenized/checkout/create`,
    executePayment: `${baseUrl}/tokenized/checkout/execute`,
    queryPayment: `${baseUrl}/tokenized/checkout/payment/status`,
    searchTransaction: `${baseUrl}/tokenized/checkout/general/searchTransaction`,
    refundPayment: `${baseUrl}/tokenized/checkout/payment/refund`,
    refundPaymentFallback: null,
  };
};

const logBkashError = (label, url, error) => {
  console.error(label, {
    url,
    status: error.response?.status,
    statusText: error.response?.statusText,
    data: error.response?.data,
    message: error.message,
  });
};

const isAuthRetryable = (error) => {
  const status = error.response?.status;
  const msg = error.response?.data?.message || error.response?.data?.statusMessage;
  return status === 401 || status === 403 || msg === "Unauthorized";
};

const normalizePaymentResponse = (data) => {
  if (!data || typeof data !== "object") return data;
  const paymentID = data.paymentID || data.paymentId;
  const bkashURL = data.bkashURL || data.redirectUrl || data.bkashUrl;
  const trxID = data.trxID || data.trxId;
  const refundTrxID = data.refundTrxID || data.refundTrxId;
  const originalTrxID = data.originalTrxID || data.originalTrxId;
  const amount = data.amount ?? data.refundAmount;
  const statusCode =
    data.statusCode ||
    (paymentID || trxID || refundTrxID || data.transactionStatus === "Completed"
      ? "0000"
      : data.errorCode);
  const statusMessage =
    data.statusMessage || data.errorMessage || data.message || "";

  return {
    ...data,
    ...(paymentID ? { paymentID } : {}),
    ...(bkashURL ? { bkashURL } : {}),
    ...(trxID ? { trxID } : {}),
    ...(refundTrxID ? { refundTrxID } : {}),
    ...(originalTrxID ? { originalTrxID } : {}),
    ...(amount !== undefined ? { amount } : {}),
    statusCode,
    statusMessage,
  };
};

export const getBkashHeaders = async (forceRefresh = false) => {
  const { baseUrl, isV2, username, password, appKey, appSecret } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);

  try {
    await connectDB();

    if (!forceRefresh) {
      // Check for valid token scoped to the current baseUrl & appKey (with 5 min safety margin)
      const cachedToken = await BkashToken.findOne({ baseUrl, appKey }).sort({ createdAt: -1 });
      const now = new Date();

      if (cachedToken && new Date(cachedToken.expiresAt) > new Date(now.getTime() + 5 * 60 * 1000)) {
        return {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: cachedToken.id_token,
          "X-App-Key": appKey,
        };
      }
    }

    // If no valid token or forceRefresh, grant a new one
    console.log(`Granting new bKash token (${isV2 ? "v2" : "v1.2.0-beta"})...`);
    const { data } = await axios.post(
      endpoints.grantToken,
      {
        app_key: appKey,
        app_secret: appSecret,
      },
      {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          username,
          password,
        },
        timeout: 30000,
      }
    );

    const idToken = data.id_token || data.idToken;
    const refreshToken = data.refresh_token || data.refreshToken || null;
    const expiresIn = parseInt(data.expires_in || data.expiresIn, 10) || 3600;

    if (idToken) {
      // Save new token to DB (Delete old ones for this env/app first to keep it clean)
      await BkashToken.deleteMany({ baseUrl, appKey });
      await BkashToken.create({
        id_token: idToken,
        refresh_token: refreshToken,
        baseUrl,
        appKey,
        expiresAt: new Date(Date.now() + expiresIn * 1000),
      });

      return {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: idToken,
        "X-App-Key": appKey,
      };
    } else {
      console.error("bKash Grant Token Unexpected Response:", data);
      throw new Error(data.statusMessage || data.errorMessage || "Failed to grant token");
    }
  } catch (error) {
    logBkashError("bKash Auth Error:", endpoints.grantToken, error);
    throw new Error("Failed to authenticate with bKash");
  }
};

export const createBkashPayment = async (amount, invoiceNumber, callbackURL, phone) => {
  const { baseUrl, isV2 } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);
  const payload = {
    mode: "0011",
    payerReference: phone || "01887876580", // Use customer phone or fallback
    callbackURL,
    amount: amount.toString(),
    currency: "BDT",
    intent: "sale",
    merchantInvoiceNumber: invoiceNumber,
  };

  try {
    const headers = await getBkashHeaders();
    const { data } = await axios.post(endpoints.createPayment, payload, {
      headers,
      timeout: 30000,
    });

    return normalizePaymentResponse(data);
  } catch (error) {
    if (isAuthRetryable(error)) {
      console.log("Auth error detected on create payment, retrying with fresh token...");
      try {
        const headers = await getBkashHeaders(true);
        const { data } = await axios.post(endpoints.createPayment, payload, {
          headers,
          timeout: 30000,
        });
        return normalizePaymentResponse(data);
      } catch (retryError) {
        logBkashError("bKash Create Payment Retry Error:", endpoints.createPayment, retryError);
        throw new Error("Failed to create bKash payment");
      }
    }
    logBkashError("bKash Create Payment Error:", endpoints.createPayment, error);
    throw new Error("Failed to create bKash payment");
  }
};

export const executeBkashPayment = async (paymentID) => {
  const { baseUrl, isV2 } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);

  try {
    const headers = await getBkashHeaders();
    const { data } = await axios.post(
      endpoints.executePayment,
      { paymentID },
      { headers, timeout: 30000 }
    );

    return normalizePaymentResponse(data);
  } catch (error) {
    if (isAuthRetryable(error)) {
      console.log("Auth error detected on execute payment, retrying with fresh token...");
      try {
        const headers = await getBkashHeaders(true);
        const { data } = await axios.post(
          endpoints.executePayment,
          { paymentID },
          { headers, timeout: 30000 }
        );
        return normalizePaymentResponse(data);
      } catch (retryError) {
        logBkashError("bKash Execute Payment Retry Error:", endpoints.executePayment, retryError);
        throw new Error("Failed to execute bKash payment");
      }
    }
    logBkashError("bKash Execute Payment Error:", endpoints.executePayment, error);
    throw new Error("Failed to execute bKash payment");
  }
};

// Mandatory: Call this if Execute API does not respond within 30 seconds
export const queryBkashPayment = async (paymentID) => {
  const { baseUrl, isV2 } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);

  try {
    const headers = await getBkashHeaders();
    const { data } = await axios.post(
      endpoints.queryPayment,
      { paymentID },
      { headers, timeout: 30000 }
    );
    return normalizePaymentResponse(data);
  } catch (error) {
    if (isAuthRetryable(error)) {
      try {
        const headers = await getBkashHeaders(true);
        const { data } = await axios.post(
          endpoints.queryPayment,
          { paymentID },
          { headers, timeout: 30000 }
        );
        return normalizePaymentResponse(data);
      } catch (retryError) {
        logBkashError("bKash Query Payment Retry Error:", endpoints.queryPayment, retryError);
        throw new Error("Failed to query bKash payment");
      }
    }
    logBkashError("bKash Query Payment Error:", endpoints.queryPayment, error);
    throw new Error("Failed to query bKash payment");
  }
};

// Search transaction by bKash Transaction ID
export const searchBkashTransaction = async (trxID) => {
  const { baseUrl, isV2 } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);

  try {
    const headers = await getBkashHeaders();
    const { data } = await axios.post(
      endpoints.searchTransaction,
      { trxID },
      { headers, timeout: 30000 }
    );
    return normalizePaymentResponse(data);
  } catch (error) {
    if (isAuthRetryable(error)) {
      try {
        const headers = await getBkashHeaders(true);
        const { data } = await axios.post(
          endpoints.searchTransaction,
          { trxID },
          { headers, timeout: 30000 }
        );
        return normalizePaymentResponse(data);
      } catch (retryError) {
        logBkashError("bKash Search Transaction Retry Error:", endpoints.searchTransaction, retryError);
        throw new Error("Failed to search bKash transaction");
      }
    }
    logBkashError("bKash Search Transaction Error:", endpoints.searchTransaction, error);
    throw new Error("Failed to search bKash transaction");
  }
};

// Refund a completed bKash Tokenized Checkout transaction
// Docs: https://developer.bka.sh/docs/refund-transaction
const sanitizeBkashText = (text, fallback) => {
  const cleaned = String(text || "")
    .replace(/&/g, "and")
    .replace(/[^a-zA-Z0-9\s\-_.]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 255);
  return cleaned || fallback;
};

const postRefundRequest = async (endpoints, payload, headers) => {
  try {
    const { data } = await axios.post(endpoints.refundPayment, payload, {
      headers,
      timeout: 30000,
    });
    return normalizePaymentResponse(data);
  } catch (error) {
    if (
      endpoints.refundPaymentFallback &&
      (error.response?.status === 404 || error.response?.status === 403)
    ) {
      const { data } = await axios.post(endpoints.refundPaymentFallback, payload, {
        headers,
        timeout: 30000,
      });
      return normalizePaymentResponse(data);
    }
    throw error;
  }
};

export const refundBkashPayment = async ({
  paymentID,
  trxID,
  amount,
  sku = "Turf Slot",
  reason = "Booking cancelled",
}) => {
  const { baseUrl, isV2 } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);

  const payload = {
    paymentID,
    trxID,
    amount: Number(amount).toFixed(2),
    sku: sanitizeBkashText(sku, "Turf Slot"),
    reason: sanitizeBkashText(reason, "Booking cancelled"),
  };

  try {
    const headers = await getBkashHeaders();
    return await postRefundRequest(endpoints, payload, headers);
  } catch (error) {
    if (isAuthRetryable(error)) {
      console.log("Auth error detected during refund, retrying with fresh token...");
      try {
        const headers = await getBkashHeaders(true);
        return await postRefundRequest(endpoints, payload, headers);
      } catch (retryError) {
        logBkashError("bKash Refund Payment Retry Error:", endpoints.refundPayment, retryError);
        const errMsg =
          retryError.response?.data?.statusMessage ||
          retryError.response?.data?.errorMessage ||
          retryError.response?.data?.message ||
          retryError.message ||
          "Failed to process bKash refund";
        throw new Error(errMsg);
      }
    }
    logBkashError("bKash Refund Payment Error:", endpoints.refundPayment, error);
    const errMsg =
      error.response?.data?.statusMessage ||
      error.response?.data?.errorMessage ||
      error.response?.data?.message ||
      error.message ||
      "Failed to process bKash refund";
    throw new Error(errMsg);
  }
};

// Check refund status for a transaction
export const checkBkashRefundStatus = async (paymentID, trxID) => {
  const { baseUrl, isV2 } = getBkashConfig();
  const endpoints = getEndpoints(baseUrl, isV2);

  try {
    const headers = await getBkashHeaders();
    return await postRefundRequest(endpoints, { paymentID, trxID }, headers);
  } catch (error) {
    if (isAuthRetryable(error)) {
      try {
        const headers = await getBkashHeaders(true);
        return await postRefundRequest(endpoints, { paymentID, trxID }, headers);
      } catch (retryError) {
        logBkashError("bKash Refund Status Retry Error:", endpoints.refundPayment, retryError);
        throw new Error("Failed to check bKash refund status");
      }
    }
    logBkashError("bKash Refund Status Error:", endpoints.refundPayment, error);
    throw new Error("Failed to check bKash refund status");
  }
};
