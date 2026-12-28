import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// build the private review into ignored local files only
export default defineConfig({
	plugins: [react(), tailwindcss()],
	publicDir: false,
	envDir: false,
	resolve: { alias: { "@": path.resolve(__dirname, "./src") }, dedupe: ["react", "react-dom"] },
	build: {
		outDir: "../../logs/review",
		cssCodeSplit: false,
		assetsInlineLimit: () => true,
		rolldownOptions: {
			input: path.resolve(__dirname, "./src/evalReview/main.tsx"),
			output: { codeSplitting: false, format: "es", entryFileNames: "review.js", assetFileNames: "review[extname]" },
		},
	},
})
