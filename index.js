import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { GoogleGenAI } from "@google/genai";
import { exec } from "child_process";
import { promisify } from "util";
import os from "os";

const app = express();
const server = createServer(app);
const io = new Server(server);

const asyncExec = promisify(exec);

app.use(express.static("public"));

const ai = new GoogleGenAI({
  apiKey: "YOUR OWN KEY",
});

const platform = os.platform();

async function executeCommand(command) {
  try {
    const { stdout, stderr } = await asyncExec(command, {
      shell: "powershell.exe",
      maxBuffer: 1024 * 1024 * 20,
    });

    if (stderr && stderr.trim()) {
      return `ERROR:\n${stderr}`;
    }

    return `SUCCESS:\n${stdout}`;
  } catch (error) {
    return `ERROR:\n${error.message}`;
  }
}

const executeCommandTool = {
  name: "executeCommand",
  description:
    "Execute a single PowerShell command for website creation",
  parameters: {
    type: "OBJECT",
    properties: {
      command: {
        type: "STRING",
        description: "Single PowerShell command",
      },
    },
    required: ["command"],
  },
};

io.on("connection", (socket) => {
  console.log("Client connected");

  socket.on("ask_agent", async (userPrompt) => {
    try {
      const history = [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ];

      let steps = 0;
      const MAX_STEPS = 30;

      while (steps < MAX_STEPS) {
        steps++;

        const response = await ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: history,
          config: {
            systemInstruction: `
You are an expert AI website builder.

Operating System: ${platform}

Rules:

1. Create the project folder.
2. Create index.html, style.css and script.js.
3. Use PowerShell Here Strings.

Correct example:

@'
<!DOCTYPE html>
<html>
<body>
<h1>Hello</h1>
</body>
</html>
'@ | Set-Content "calculator-app\\index.html"

4. NEVER use:
   echo huge-html > file

5. NEVER use:
   node -e "huge html"

6. Do not repeatedly run dir/ls/type.

7. Build the website completely.

8. When finished, stop tool calling and summarize.
`,
            tools: [
              {
                functionDeclarations: [executeCommandTool],
              },
            ],
          },
        });

        const functionCalls = response.functionCalls;

        if (functionCalls && functionCalls.length > 0) {
          const call = functionCalls[0];

          socket.emit("log", {
            type: "command",
            message: call.args.command,
          });

          const result = await executeCommand(
            call.args.command
          );

          socket.emit("log", {
            type: "result",
            message: result,
          });

          // IMPORTANT FIX
          history.push(response.candidates[0].content);

          history.push({
            role: "user",
            parts: [
              {
                functionResponse: {
                  name: call.name,
                  response: {
                    result,
                  },
                },
              },
            ],
          });
        } else {
          const text = response.text || "Completed.";

          socket.emit("ai_response", text);

          history.push({
            role: "model",
            parts: [{ text }],
          });

          break;
        }
      }

      if (steps >= MAX_STEPS) {
        socket.emit(
          "ai_response",
          "Stopped after maximum steps."
        );
      }
    } catch (error) {
      console.error(error);

      socket.emit(
        "ai_response",
        `AI Error: ${error.message}`
      );
    }
  });
});

server.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});