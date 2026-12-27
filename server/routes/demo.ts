import { RequestHandler } from "express";
import { sendOk } from "../lib/api-response";

export const handleDemo: RequestHandler = (req, res) => {
  sendOk(req, res, {
    message: "Hello from Express server",
  });
};
