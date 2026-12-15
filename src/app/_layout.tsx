import '../global.css'

import { Feather } from '@expo/vector-icons'
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter'
import { SpaceGrotesk_500Medium, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Slot } from 'expo-router'
import { AppIdentity, createSolanaDevnet, createSolanaMainnet, MobileWalletProvider } from '@wallet-ui/react-native-kit'
import { View } from 'react-native'
import { NetworkProvider } from '../features/network/network-provider'
import { APP_NAME, APP_URI } from '../utils/app-identity'

// Mainnet first: the provider uses networks[0], so wallet connect and
// Sign In With Solana run against mainnet-beta. Set EXPO_PUBLIC_SOLANA_RPC_URL
// to a dedicated RPC (Helius, Triton, QuickNode…); the public endpoint is rate-limited.
const MAINNET_RPC = process.env.EXPO_PUBLIC_SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com'
const networks = [createSolanaMainnet({ url: MAINNET_RPC }), createSolanaDevnet()]
// `uri` is required for the wallet to reuse its approval; see utils/app-identity.ts.
export const identity: AppIdentity = { name: APP_NAME, uri: APP_URI, icon: 'favicon.ico' }
const queryClient = new QueryClient()

export default function Layout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_700Bold,
    ...Feather.font,
  })

  // Render a blank white frame for the few ms fonts take, instead of a flash of system type.
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#FFFFFF' }} />

  return (
    <QueryClientProvider client={queryClient}>
      <NetworkProvider
        networks={networks}
        render={({ selectedNetwork }) => (
          <MobileWalletProvider cluster={selectedNetwork} identity={identity}>
            <Slot />
          </MobileWalletProvider>
        )}
      />
    </QueryClientProvider>
  )
}
