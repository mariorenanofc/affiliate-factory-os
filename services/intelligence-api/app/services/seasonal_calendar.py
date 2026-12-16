from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

# Matriz Anual do Varejo & E-commerce Brasileiro para Afiliados (Shopee & Mercado Livre)
SEASONAL_WAVES: Dict[int, Dict[str, Any]] = {
    1: {
        "month_name": "Janeiro",
        "wave_title": "Alto Verão, Viagens & Volta às Aulas",
        "double_date": "Liquida 1.1 & Esquenta 2.2",
        "hot_niches": [
            "Garrafas térmicas inox e bolsas térmicas impermeáveis",
            "Material escolar criativo, mochilas ergonômicas e lancheiras",
            "Climatizadores portáteis USB e mini ventiladores silenciosos",
            "Organizadores de mala de viagem e necessaires impermeáveis",
        ],
        "hook_angle": "Dor imediata do calor + organização prática para rotina escolar/trabalho.",
        "vitrine_tip": "Use itens de organização/térmicos na vitrine 80% e material escolar infantil nos 20% avulsos.",
    },
    2: {
        "month_name": "Fevereiro",
        "wave_title": "Carnaval, Pós-Férias & Rotina Produtiva",
        "double_date": "Shopee 2.2",
        "hot_niches": [
            "Pochetes antifurto invisíveis e capas à prova d'água para celular",
            "Powerbanks compactos de bolso (sem cabo)",
            "Suportes ergonômicos de notebook e luminárias de monitor",
            "Potes herméticos empilháveis para marmita fitness",
        ],
        "hook_angle": "Segurança na rua e retomada da rotina saudável/home office.",
        "vitrine_tip": "Ótimo mês para plantar Cookie de 7 dias com acessórios baratos de celular.",
    },
    3: {
        "month_name": "Março",
        "wave_title": "Mês do Consumidor & Renovação da Casa",
        "double_date": "Super 3.3 Dia do Consumidor (15/03)",
        "hot_niches": [
            "Mops giratórios spray e escovas elétricas de limpeza 5 em 1",
            "Trituradores elétricos de alho/temperos USB",
            "Prateleiras adesivas de banheiro em aço inox sem furo",
            "Fones Bluetooth custo-benefício para corrida",
        ],
        "hook_angle": "Economia de tempo na limpeza doméstica (vídeos satisfatórios retêm 80%+).",
        "vitrine_tip": "Foque 100% em Casa & Cozinha — o Mês do Consumidor tem altíssima conversão no Mercado Livre.",
    },
    4: {
        "month_name": "Abril",
        "wave_title": "Outono, Páscoa & Preparação Dia das Mães",
        "double_date": "Shopee 4.4",
        "hot_niches": [
            "Formas de silicone para AirFryer e confeitaria caseira",
            "Espumadores de leite portáteis (café cremoso em casa)",
            "Escovas secadoras bivolt e massageadores faciais",
            "Organizadores de acrílico para maquiagem e perfumes",
        ],
        "hook_angle": "Conforto em casa + presentes úteis que parecem caros mas cabem no bolso.",
        "vitrine_tip": "Comece a subir vídeos de presentes femininos a partir do dia 10/04 (janela T-30 Dia das Mães).",
    },
    5: {
        "month_name": "Maio",
        "wave_title": "Dia das Mães (2ª Maior Data do Ano) & Frio Chegando",
        "double_date": "Shopee 5.5 + Semana das Mães",
        "hot_niches": [
            "Kits de autocuidado, espelhos LED com zoom e joias em inox",
            "Chaleiras elétricas com controle de temperatura",
            "Cobertores com mangas, pantufas térmicas e aquecedores portáteis",
            "Papa-bolinhas elétrico recarregável para roupas de lã",
        ],
        "hook_angle": "Demonstração antes/depois (ex: papa-bolinhas renovando blusa velha viraliza fácil!).",
        "vitrine_tip": "O papa-bolinhas elétrico é historicamente campeão de Cookie 7 dias entre maio e julho.",
    },
    6: {
        "month_name": "Junho",
        "wave_title": "Dia dos Namorados & Inverno",
        "double_date": "Shopee 6.6",
        "hot_niches": [
            "Luminárias projetoras de galáxia/pôr do sol e umidificadores lareira LED",
            "Canecas térmicas com aquecedor de mesa USB",
            "Máquinas de waffle/fondue domésticas",
            "Roupas térmicas segunda pele (gravar sempre sem exposição corporal)",
        ],
        "hook_angle": "Clima aconchegante no quarto/sala + presente criativo de casal.",
        "vitrine_tip": "Umidificador efeito chama tem retenção hipnótica nos primeiros 3 segundos.",
    },
    7: {
        "month_name": "Julho",
        "wave_title": "Férias Escolares, Inverno Forte & Pet",
        "double_date": "Aniversário Shopee 7.7 (Comissões Extras!)",
        "hot_niches": [
            "Caminhas térmicas pet, fontes de água inox para gatos e escovas tira-pelo a vapor",
            "Jogos educativos magnéticos e projetores portáteis Wi-Fi para sala",
            "Seladoras a vácuo domésticas para conservar alimentos",
            "Suportes veiculares para tablet no banco traseiro (viagem com crianças)",
        ],
        "hook_angle": "No 7.7 a Shopee libera cupons agressivos: qualquer clique ativa carrinhos grandes!",
        "vitrine_tip": "Nicho Pet (escova a vapor tira-pelo) tem baixíssima rejeição e viraliza no Instagram Dark.",
    },
    8: {
        "month_name": "Agosto",
        "wave_title": "Dia dos Pais & Volta às Aulas 2º Semestre",
        "double_date": "Shopee 8.8",
        "hot_niches": [
            "Parafusadeiras compactas USB e kits de chaves de precisão magnéticas",
            "Barbeadores elétricos retrô à prova d'água e aparadores",
            "Lanternas táticas LED recarregáveis e compressores de pneu portáteis",
            "Carteiras slim antifurto RFID",
        ],
        "hook_angle": "Demonstração prática resolvendo um aperto em 5 segundos (ex: calibrar pneu na garagem).",
        "vitrine_tip": "Ferramentas compactas convertem muito bem no Mercado Livre Clips.",
    },
    9: {
        "month_name": "Setembro",
        "wave_title": "Semana do Brasil, Primavera & Esquenta Verão",
        "double_date": "Super 9.9 Dia de Compras (Pico de Afiliados!)",
        "hot_niches": [
            "Organizadores de geladeira em acrílico transparente",
            "Balanças digitais de cozinha e bioimpedância Bluetooth",
            "Robôs varredores compactos e aspiradores portáteis automotivos",
            "Moda praia e óculos UV400 (usar sempre foto de produto / Flat-Lay!)",
        ],
        "hook_angle": "Organização estilo 'restock ASMR' de geladeira e despensa.",
        "vitrine_tip": "Setembro foi exatamente o mês de virada do Vídeo 1 (Bruna): constância diária para colher no 9.9 e 10.10.",
    },
    10: {
        "month_name": "Outubro",
        "wave_title": "Dia das Crianças & Pré-Temporada Black Friday",
        "double_date": "Shopee 10.10",
        "hot_niches": [
            "Mini impressoras térmicas Bluetooth sem tinta (febre infantil/estudos)",
            "Lousas mágicas LCD, câmeras instantâneas infantis e drones iniciantes",
            "Fitas LED RGB inteligentes sincronizadas com música",
            "Dispensers automáticos de pasta de dente e sabonete espuma",
        ],
        "hook_angle": "Presente tecnológico acessível que surpreende crianças e adultos.",
        "vitrine_tip": "Mini impressora térmica sem tinta é campeã absoluta de comentários 'EU QUERO' no Reels.",
    },
    11: {
        "month_name": "Novembro",
        "wave_title": "11.11 + Black Friday (Maior Mês de Faturamento do Ano)",
        "double_date": "Mega 11.11 Shopee + Black Friday ML",
        "hot_niches": [
            "Fritadeiras AirFryer acessórios, cafeteiras portáteis e mixers",
            "Smartwatches custo-benefício, fones ANC e carregadores 3 em 1",
            "Fechaduras digitais biométricas e câmeras Wi-Fi lâmpada 360°",
            "Malas de bordo rígidas ABS (preparação férias de dezembro)",
        ],
        "hook_angle": "Foque na utilidade real (NUNCA cite o preço falado no vídeo para valer tanto no 11.11 quanto na Black Friday!).",
        "vitrine_tip": "Plante o máximo de vídeos nos 10 dias anteriores ao 11.11 e à Black Friday para dominar o Cookie de 7 dias.",
    },
    12: {
        "month_name": "Dezembro",
        "wave_title": "Natal, Amigo Secreto, Viagens de Fim de Ano & Pré-Verão",
        "double_date": "Shopee 12.12 Natal",
        "hot_niches": [
            "Presentes criativos de Amigo Secreto (canecas mixer automáticas, mini massageadores)",
            "Organizadores de cabos/malas e balanças portáteis de bagagem",
            "Churrasqueiras portáteis, kits de tábua/faca e coolers térmicos",
            "Iluminação solar externa à prova d'água para quintal e varanda",
        ],
        "hook_angle": "Solução de presente útil sem erro + praticidade para receber família em casa ou viajar.",
        "vitrine_tip": "Após o dia 18/12 (prazo de frete de Natal), vire 100% da produção para Alto Verão e Volta às Aulas (Janeiro)!",
    },
}


def get_seasonal_intelligence(month_override: Optional[int] = None) -> Dict[str, Any]:
    now = datetime.now()
    current_month = month_override if (month_override and 1 <= month_override <= 12) else now.month

    # Janela preditiva T+35 dias (antecipação estratégica antes da concorrência)
    future_date = now + timedelta(days=35)
    next_month = ((current_month) % 12) + 1 if month_override else future_date.month

    current_wave = SEASONAL_WAVES[current_month]
    predictive_wave = SEASONAL_WAVES[next_month]

    return {
        "reference_date": now.strftime("%d/%m/%Y"),
        "current_window": {
            "month": current_month,
            **current_wave,
        },
        "predictive_t35_window": {
            "month": next_month,
            "lead_days": 35,
            "rationale": "Antecipação T-35 dias: vídeos publicados hoje indexam no algoritmo e ganham histórico de vendas antes da saturação dos afiliados amadores.",
            **predictive_wave,
        },
    }
